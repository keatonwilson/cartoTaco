// POST /api/agent { query, history } → { reply, actions, tier, run_id }
// Signed-in only. Each user gets a daily token budget (ai_usage, migration
// 040); over it, or when Anthropic refuses the call (e.g. the workspace spend
// limit), the concierge answers from the free rules tier only.
import { json, error } from '@sveltejs/kit';
import { dev } from '$app/environment';
import { env } from '$env/dynamic/private';
import { runConcierge, traceClient } from '$lib/server/agent/concierge.js';
import { DEFAULT_MODELS } from '$lib/server/agent/models.js';
import { getCatalog } from '$lib/server/catalog.js';
import { getKb } from '$lib/server/kb.js';
import { PROMPT_VERSION } from '$lib/server/agent/prompt.js';
import { capture } from '$lib/server/analytics.js';
import { Client } from 'langsmith';

export const config = { maxDuration: 60 };

const DAILY_TOKENS = Number(env.AI_DAILY_TOKENS) || 200_000;
const MAX_QUERY = 500;
const MAX_TURNS = 12;
const MAX_TURN_CHARS = 2000;

// Today in Tucson, matching the ai_usage.day default
const tucsonDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Phoenix' });

/** Only what the concierge needs: no client-supplied system prompts, tools or roles. */
function parseBody(body) {
  const query = typeof body?.query === 'string' ? body.query.trim() : '';
  if (!query || query.length > MAX_QUERY) return null;
  const history = (Array.isArray(body.history) ? body.history : [])
    .slice(-MAX_TURNS)
    .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_TURN_CHARS) }));
  return { query, history };
}

async function overBudget(supabase) {
  const { data, error: err } = await supabase
    .from('ai_usage').select('input_tokens, output_tokens').eq('day', tucsonDay()).maybeSingle();
  // ponytail: fail closed, except in dev, where .env points at a database that may predate migration 040
  if (err) return !dev;
  return (data?.input_tokens ?? 0) + (data?.output_tokens ?? 0) >= DAILY_TOKENS;
}

export async function POST({ request, locals }) {
  const { supabase, session } = locals;
  if (!session || !supabase) throw error(401, 'Sign in to use the concierge');

  const input = parseBody(await request.json().catch(() => null));
  if (!input) throw error(400, `Send a query of 1–${MAX_QUERY} characters`);
  const started = Date.now();

  // Both favorites tables are own-rows-only under RLS
  const [catalog, kb, favorites, salsas, over] = await Promise.all([
    getCatalog(supabase),
    getKb(),
    supabase.from('user_favorites').select('est_id'),
    supabase.from('user_favorite_salsas').select('salsa_styles(slug, name, heat_min, heat_max, smoke, acid, sweet, chunk, rich)'),
    overBudget(supabase)
  ]);
  const user = {
    favoriteIds: new Set((favorites.data ?? []).map((f) => f.est_id)),
    // Feeds recommend_for_me, as on the profile page's taste profile
    favouriteSalsas: (salsas.data ?? []).map((r) => r.salsa_styles).filter(Boolean)
  };
  // Shared with runConcierge, so calls made before a failure still count
  const calls = [];
  const args = { ...input, catalog, kb, user, calls, rulesOnly: over ? 'budget' : false };

  let result;
  let fellBack = false;
  try {
    result = await runConcierge(args);
  } catch (err) {
    console.error('concierge failed, answering from rules', err);
    fellBack = true;
    result = await runConcierge({ ...args, calls: [], rulesOnly: 'unavailable' });
  }

  const sum = (k) => calls.reduce((n, c) => n + (c.usage?.[k] ?? 0), 0);
  const usage = {
    input_tokens: sum('input_tokens'),
    output_tokens: sum('output_tokens'),
    escalated: calls.some((c) => c.model === DEFAULT_MODELS.escalation),
    cost_usd: calls.reduce((n, c) => n + c.cost, 0)
  };
  if (calls.length) {
    const { error: err } = await supabase.rpc('record_ai_usage', {
      p_input_tokens: usage.input_tokens,
      p_output_tokens: usage.output_tokens,
      p_escalated: usage.escalated,
      p_cost_usd: usage.cost_usd
    });
    if (err) console.error('record_ai_usage', err.message);
  }

  // Foods the knowledgebase has no entry for, as LangSmith feedback `kb_miss` on the trace,
  // which cocina's gap filler reads and researches. Feedback, not run metadata: on Vercel
  // some traces never receive their final update, while feedback is its own awaited call
  const misses = new Set((result.kb_lookups ?? []).filter((l) => !l.slug).map((l) => l.name));
  if (misses.size && result.run_id && env.LANGSMITH_API_KEY) {
    const ls = new Client({ apiKey: env.LANGSMITH_API_KEY });
    await Promise.all([...misses].map((name) => ls.createFeedback(result.run_id, 'kb_miss', { value: name })))
      .catch((err) => console.error('kb_miss feedback', err.message));
  }

  // Traces left `pending` with no output (#92): the closing update was still queued when the
  // function froze. Waiting here costs one batch send, after the reply is already built.
  // The dashboard's summary goes out alongside: numbers only, the text stays in LangSmith
  await Promise.all([
    traceClient.awaitPendingTraceBatches().catch((err) => console.error('trace flush', err.message)),
    capture(session.user.id, 'concierge_request', {
      ...usage,
      tier: result.tier,
      intent: result.route?.intent ?? null,
      escalation_reason: result.escalation_reason ?? null,
      rules_only: fellBack ? 'unavailable' : over ? 'budget' : null,
      calls: calls.length,
      latency_ms: Date.now() - started,
      kb_misses: misses.size,
      action_types: result.actions.map((a) => a.type),
      run_id: result.run_id ?? null,
      prompt_version: PROMPT_VERSION
    })
  ]);

  return json({ reply: result.reply, actions: result.actions, tier: result.tier, run_id: result.run_id ?? null });
}
