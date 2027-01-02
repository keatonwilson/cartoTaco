// pnpm posthog:dashboard — create or update the "CartoTaco" PostHog dashboard
// (docs/MONITORING.md). Safe to re-run: insights are matched by name on the
// dashboard and updated in place; new ones are added. Insights removed here
// are left on the dashboard for you to delete by hand.
// Needs POSTHOG_PERSONAL_API_KEY (scopes: dashboard:write, insight:write;
// a real secret, local only) and POSTHOG_PROJECT_ID in .env.
const KEY = process.env.POSTHOG_PERSONAL_API_KEY;
const PROJECT = process.env.POSTHOG_PROJECT_ID;
const HOST = process.env.POSTHOG_API_HOST || 'https://us.posthog.com';
const DASHBOARD = 'CartoTaco';

if (!KEY || !/^\d+$/.test(PROJECT ?? '')) {
  console.error('Set POSTHOG_PERSONAL_API_KEY and a numeric POSTHOG_PROJECT_ID in .env');
  process.exit(1);
}

async function api(method, path, body) {
  const res = await fetch(`${HOST}/api/projects/${PROJECT}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(data)}`);
  return data;
}

// ── Query builders ──
// The landing page (cartoTaco_site) reports to the same project with surface = 'site';
// app events carry no surface.
const prop = (key, value, operator = 'exact') => ({ key, value: [value], operator, type: 'event' });
const APP = [prop('env', 'production'), prop('surface', 'site', 'is_not')];
const SITE = [prop('env', 'production'), prop('surface', 'site')];
const ev = (event, extra = {}) => ({ kind: 'EventsNode', event, name: event, ...extra });
const trends = (series, { interval = 'day', from = '-30d', breakdown, display, formula, where = APP } = {}) => ({
  kind: 'InsightVizNode',
  source: {
    kind: 'TrendsQuery',
    series,
    interval,
    dateRange: { date_from: from },
    properties: where,
    ...(breakdown && { breakdownFilter: { breakdown, breakdown_type: 'event' } }),
    trendsFilter: { ...(display && { display }), ...(formula && { formula }) }
  }
});
const sql = (query) => ({ kind: 'DataTableNode', source: { kind: 'HogQLQuery', query } });

const FEATURE_EVENTS = ['spot_opened', 'search_selected', 'favorite_toggled', 'salsa_favorite_toggled',
  'vibe_voted', 'trail_started', 'compare_added', 'summit_created', 'summit_voted'];
const CR = 'concierge_request';

const INSIGHTS = [
  // Usage
  { name: 'Active users (DAU / WAU / MAU)', query: trends([
    ev('$pageview', { name: 'DAU', math: 'dau' }),
    ev('$pageview', { name: 'WAU', math: 'weekly_active' }),
    ev('$pageview', { name: 'MAU', math: 'monthly_active' })
  ], { from: '-90d' }) },
  { name: 'Total unique users (all time)', query: sql(`
    select count(distinct person_id) as users from events where properties.env = 'production' and coalesce(properties.surface, '') != 'site'`) },
  // From the nightly data-health job; the true total, since PostHog only knows accounts that signed in since launch
  { name: 'Accounts', query: trends([
    ev('account_counts', { name: 'Total', math: 'max', math_property: 'total' }),
    ev('account_counts', { name: 'Confirmed', math: 'max', math_property: 'confirmed' })
  ], { from: '-180d' }) },
  { name: 'Sign-ups per week', query: trends([ev('signed_up', { math: 'total' })], { interval: 'week', from: '-180d' }) },
  { name: 'Funnel: visit → sign up → favorite', query: { kind: 'InsightVizNode', source: {
    kind: 'FunnelsQuery', series: [ev('$pageview'), ev('signed_up'), ev('favorite_toggled')],
    dateRange: { date_from: '-90d' }, properties: APP,
    funnelsFilter: { funnelWindowInterval: 14, funnelWindowIntervalUnit: 'day' } } } },
  { name: 'Lifecycle (weekly)', query: { kind: 'InsightVizNode', source: {
    kind: 'LifecycleQuery', series: [ev('$pageview')], interval: 'week',
    dateRange: { date_from: '-90d' }, properties: APP } } },
  { name: 'Weekly retention', query: { kind: 'InsightVizNode', source: {
    kind: 'RetentionQuery', properties: APP, dateRange: { date_from: '-8w' },
    retentionFilter: {
      targetEntity: { id: '$pageview', type: 'events' }, returningEntity: { id: '$pageview', type: 'events' },
      period: 'Week', totalIntervals: 8, retentionType: 'retention_first_time'
    } } } },
  { name: 'Top pages', query: trends([ev('$pageview', { math: 'total' })],
    { breakdown: '$pathname', display: 'ActionsTable' }) },
  { name: 'Session length (median, minutes)', query: sql(`
    select toStartOfWeek(start) as week, round(median(dateDiff('second', start, finish)) / 60, 1) as median_minutes,
      count() as sessions
    from (select $session_id, min(timestamp) as start, max(timestamp) as finish from events
          where properties.env = 'production' and coalesce(properties.surface, '') != 'site' and timestamp > now() - interval 90 day and $session_id != ''
          group by $session_id)
    group by week order by week desc`) },
  // Landing page (cartotaco.com)
  { name: 'Site visitors', query: trends([ev('$pageview', { math: 'dau' })], { from: '-90d', where: SITE }) },
  { name: 'Site referrers', query: trends([ev('$pageview', { math: 'total' })],
    { breakdown: '$referring_domain', display: 'ActionsTable', where: SITE }) },
  { name: 'Site → app clicks', query: trends([ev('app_link_clicked', { math: 'total' })],
    { breakdown: 'to', where: SITE }) },
  { name: 'App visitors from the site', query: trends([ev('$pageview', { math: 'dau',
    properties: [prop('$referring_domain', 'cartotaco.com', 'icontains')] })], { from: '-90d' }) },
  // Features
  { name: 'Feature use (weekly)', query: trends(FEATURE_EVENTS.map((e) => ev(e, { math: 'total' })),
    { interval: 'week', from: '-90d' }) },
  { name: 'Funnel: visit → open spot → favorite', query: { kind: 'InsightVizNode', source: {
    kind: 'FunnelsQuery', series: [ev('$pageview'), ev('spot_opened'), ev('favorite_toggled')],
    dateRange: { date_from: '-30d' }, properties: APP,
    funnelsFilter: { funnelWindowInterval: 1, funnelWindowIntervalUnit: 'day' } } } },
  { name: 'Most opened spots', query: trends([ev('spot_opened', { math: 'total' })],
    { breakdown: 'est_id', display: 'ActionsTable' }) },
  // Concierge
  { name: 'Concierge requests by tier', query: trends([ev(CR, { math: 'total' })], { breakdown: 'tier' }) },
  { name: 'Concierge cost per day (USD)', query: trends([ev(CR, { math: 'sum', math_property: 'cost_usd' })]) },
  { name: 'Concierge latency (ms)', query: trends([
    ev(CR, { name: 'p50', math: 'median', math_property: 'latency_ms' }),
    ev(CR, { name: 'p95', math: 'p95', math_property: 'latency_ms' })
  ]) },
  { name: 'Concierge escalation rate', query: trends([
    ev(CR, { math: 'total', properties: [{ key: 'escalated', value: ['true'], operator: 'exact', type: 'event' }] }),
    ev(CR, { math: 'total' })
  ], { interval: 'week', from: '-90d', formula: 'A / B' }) },
  { name: 'Concierge degraded answers', query: trends([ev(CR, { math: 'total',
    properties: [{ key: 'rules_only', operator: 'is_set', type: 'event' }] })], { breakdown: 'rules_only' }) },
  { name: 'Concierge 👍 share', query: trends([ev('concierge_feedback', { math: 'avg', math_property: 'score' })],
    { interval: 'week', from: '-90d' }) },
  { name: 'Knowledgebase misses', query: trends([ev(CR, { math: 'sum', math_property: 'kb_misses' })]) },
  { name: 'Recent concierge requests', query: sql(`
    select timestamp, properties.tier as tier, properties.intent as intent, properties.latency_ms as ms,
      properties.cost_usd as cost, properties.escalation_reason as escalation, properties.rules_only as rules_only,
      properties.run_id as run_id
    from events where event = '${CR}' and properties.env = 'production'
    order by timestamp desc limit 50`) }
];

async function main() {
  // Fail on a bad query before touching the dashboard (needs the key's query:read scope)
  for (const { name, query } of INSIGHTS) {
    const err = await api('POST', 'query/', { query: query.source }).then(() => null, (e) => e);
    if (err?.message.includes("scope 'query:read'")) {
      console.warn('Key lacks query:read: skipping the dry run, charts are only checked by PostHog on save');
      break;
    }
    if (err) throw new Error(`"${name}" doesn't run: ${err.message}`);
  }

  const { results } = await api('GET', `dashboards/?search=${encodeURIComponent(DASHBOARD)}&limit=100`);
  let dash = results.find((d) => d.name === DASHBOARD && !d.deleted);
  dash = dash ? await api('GET', `dashboards/${dash.id}/`)
    : await api('POST', 'dashboards/', { name: DASHBOARD, description: 'Built by scripts/posthog-dashboard.js; edit there' });
  const existing = new Map((dash.tiles ?? []).filter((t) => t.insight).map((t) => [t.insight.name, t.insight.id]));

  for (const { name, query } of INSIGHTS) {
    const id = existing.get(name);
    if (id) await api('PATCH', `insights/${id}/`, { query });
    else await api('POST', 'insights/', { name, query, dashboards: [dash.id] });
    console.log(`${id ? 'updated' : 'created'}  ${name}`);
  }
  console.log(`\n${HOST}/project/${PROJECT}/dashboard/${dash.id}`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
