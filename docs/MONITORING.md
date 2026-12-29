# Monitoring & analytics

One free PostHog Cloud project holds usage, feature events, concierge health and
errors. LangSmith stays the place for full concierge traces and evals; every
concierge event carries the `run_id` that opens its trace.

## Setup

1. Create a PostHog Cloud project (US). Copy the project API key (`phc_…`).
2. In Vercel, set `VITE_POSTHOG_KEY` (and `VITE_POSTHOG_HOST` if not US) for
   **Production** and **Preview** (staging is a Preview deploy). It's a public
   key, baked in at build time, so redeploy after setting it.
3. Locally, put it in `.env` to see your own clicks (`env = development`).

Without the key nothing is sent: dev, tests and CI stay silent.

The landing page (cartotaco.com, the `cartoTaco_site` repo) reports to the same
project. Set `PUBLIC_POSTHOG_KEY` (the same `phc_` key) in its Cloudflare Pages
build variables and redeploy. Its events carry `surface = site`; app events have
no `surface`, and app charts exclude the site. It sends `$pageview`,
`$pageleave`, `$autocapture`, `$exception` and `app_link_clicked` (`to`: the app
path). The two domains don't share a cookie, so a visitor counts once on each and
there is no cross-domain funnel.

## What's sent

Every event has an `env` property (`production`, `preview`, `development`).
Filter dashboards to `env = production`. People are identified by their
Supabase uuid only; signed-out visitors stay anonymous.

| Event | From | Properties |
|---|---|---|
| `$pageview`, `$pageleave` | posthog-js (`src/lib/analytics.js`) | automatic; SvelteKit navigations included |
| `$autocapture` | posthog-js | clicks and form submits |
| `$exception` | posthog-js, `handleError` in `hooks.server.js` | browser errors and server 5xx |
| `spot_opened` | `Map.svelte` (URL sync) | `est_id` |
| `search_selected` | `QuickSearch.svelte` | `kind` (`spot`/`filter`), `field` it matched on. Never the query text |
| `favorite_toggled` | `favoritesStore.js` | `est_id`, `on` |
| `salsa_favorite_toggled` | `salsaFavoritesStore.js` | `slug`, `on` |
| `vibe_voted` | `vibeVotesStore.js` | `est_id`, `dimension`, `on` |
| `trail_started`, `trail_ended` | `trailStore.js` | `stops`, `mode` on end |
| `compare_added` | `comparisonStore.js` | `est_id` |
| `summit_created`, `summit_voted` | `/vote` pages | `spots` |
| `signed_up` | `signUp()` in `authStore.js` | none; an already-registered email doesn't count |
| `account_counts` | nightly `data-health.yml` (server, no person) | `total`, `confirmed`, `new_7d` from `auth.users`. Needs the repo variable `POSTHOG_PROJECT_KEY` (the public `phc_` key); the step is skipped without it |
| `concierge_request` | `/api/agent` (server) | `tier`, `intent`, `escalation_reason`, `rules_only` (`budget`/`unavailable`/null), `calls`, `input_tokens`, `output_tokens`, `cost_usd`, `escalated`, `latency_ms`, `kb_misses`, `action_types`, `run_id`, `prompt_version`. No query or reply text |
| `concierge_feedback` | `/api/agent/feedback` (server) | `score` (0/1), `run_id` |

Session recording is off (`disable_session_recording`); flip it on in
`analytics.js` if wanted (free plan: 5k recordings/month).

## Dashboard

Built in code: `pnpm posthog:dashboard` (`scripts/posthog-dashboard.js`)
creates or updates the "CartoTaco" dashboard, matching charts by name, so
change a chart there and re-run rather than editing it in PostHog. Charts
removed from the script stay on the dashboard until deleted by hand. Needs in
`.env` (local only, never Vercel): `POSTHOG_PERSONAL_API_KEY` (a personal key,
a real secret, scopes `dashboard:write` + `insight:write`, plus `query:read`
to dry-run every chart before saving) and `POSTHOG_PROJECT_ID`. All charts are
filtered to `env = production`.

**Usage**
- Active users: Trends, `$pageview`, unique users, three series at daily / weekly / monthly active (DAU/WAU/MAU)
- Lifecycle: `$pageview`, weekly (new / returning / resurrecting / dormant)
- Retention: `$pageview` → `$pageview`, weekly
- Web analytics (its own tab): visitors, session duration, bounce rate, top paths, referrers, devices
- Total unique users: distinct people since launch. Counts browsers, not humans: two devices or cleared cookies count twice
- Accounts: total and confirmed, nightly from `auth.users`, the true count including accounts from before analytics
- Sign-ups per week, and the funnel visit → `signed_up` → `favorite_toggled` (14-day window)

**Landing page**
- Visitors, referrers, clicks through to the app, and app visitors referred by cartotaco.com

**Features**
- Trends, total count, one series per feature event above, weekly
- Funnel: `$pageview` → `spot_opened` → `favorite_toggled`
- Top spots: `spot_opened` broken down by `est_id`

**Concierge**
- Requests per day broken down by `tier`
- Cost per day: `concierge_request`, sum of `cost_usd`
- Latency: `concierge_request`, p50 and p95 of `latency_ms`
- Escalation rate: formula, count where `escalated = true` ÷ all
- Degraded answers: count broken down by `rules_only`
- 👍 share: `concierge_feedback`, average of `score`
- Knowledgebase misses: sum of `kb_misses`
- Recent requests: SQL insight or events table with `run_id`; paste one into LangSmith to open the trace

**Errors**: Error tracking → Issues.

## Limits and caveats

- Free plan: 1M events, 100k exceptions per month. Events past the limit are dropped.
- Ad blockers drop some browser events (server events are unaffected). A `/ingest`
  reverse proxy fixes it if the numbers look low.
- PostHog sets a first-party cookie for the anonymous id.
