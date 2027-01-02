# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

CartoTaco is an interactive map-based application for exploring taco establishments in Tucson, AZ. Built with SvelteKit, it features an optimized architecture that fetches all site data in a single database query using a Supabase view. The app supports user authentication, favorites, trail building (multi-stop route planning), location submissions, theme switching, and group decision voting (Taco Summit).

## Workflow

Branch off `staging`. PR into `staging`, verify on the staging deploy, then PR
`staging` → `main` to ship. Merging to either branch deploys that environment and
applies any new migrations to its database (`.github/workflows/migrate.yml`).

Never apply SQL through the Supabase editor — CI then believes the migration
never ran. Vercel previews have no database of their own, so a PR that adds a
migration won't work on its preview URL until it reaches `staging`.

Full detail in `docs/DEPLOYMENT.md`.

## Development Commands

- `pnpm install` - Install dependencies (use pnpm, not npm)
- `pnpm dev` - Start development server at http://localhost:5175
- `pnpm build` - Build for production
- `pnpm preview` - Preview production build
- `pnpm check` - Run Svelte type checking
- `pnpm check:watch` - Run type checking in watch mode
- `pnpm test` - Run unit tests (vitest)
- `pnpm test:watch` - Run tests in watch mode
- `pnpm eval` - Run the concierge golden set (needs `ANTHROPIC_API_KEY`; `--limit`, `--category`, `--judge`, `--matrix`, `--local`). With `LANGSMITH_API_KEY` it syncs the golden file to the LangSmith dataset and runs each config as an experiment
- `pnpm posthog:dashboard` - Create or update the PostHog dashboard from `scripts/posthog-dashboard.js` (needs `POSTHOG_PERSONAL_API_KEY`/`POSTHOG_PROJECT_ID`; see `docs/MONITORING.md`)
- `pnpm eval:sync` - Sync `evals/golden/concierge.jsonl` to the LangSmith dataset without running anything
- `pnpm agent:chat` - Concierge REPL against the eval fixture (`--fan` signs in a user with favorites)
- `pnpm eval:fixture` - Refresh `evals/fixtures/sites_snapshot.json` from Supabase
- `pnpm eval:kb-fixture kb-YYYY.MM.DD` - Pin the knowledgebase snapshot the evals use: replaces `evals/fixtures/kb-*.jsonl` with that cocina release (commit it; moving the pin is a deliberate PR)

CI (`.github/workflows/ci.yml`) runs check, test, and build on every PR. `agent-evals.yml` runs `pnpm eval --judge` on PRs touching the concierge (needs the `ANTHROPIC_API_KEY` secret; see `docs/DEPLOYMENT.md`). Node 24 (`.nvmrc`, CI, and the Vercel runtime agree).

## Environment Setup

Required environment variables in `.env` (`.env.example` also lists the optional concierge keys: `ANTHROPIC_API_KEY`, `LANGSMITH_*`, per-tier model overrides):
```
VITE_SUPABASE_URL=your_supabase_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
VITE_MAPBOX_KEY=your_mapbox_api_key
```

## Rules that break things when missed

- **Migrations**: `supabase migration new <name>`, applied only by CI. Never paste SQL into the Supabase editor.
- **`sites_complete` view**: `schema/sites_complete_view.sql` is the source of truth; a migration that rebuilds the view copies from it.
- **Site logic** lives in `src/lib/siteModel.js` (pure, shared with the server and evals), not in the stores.
- **Plain-Node imports**: `siteModel`/`search`/`intentRules`/`hours`/`dataWrangling` import each other with explicit `.js` extensions, or `pnpm eval` breaks.
- **Coordinates**: every map-facing path goes through `hasValidCoordinates()` (NULL reads as `[0, 0]` in Mapbox). Its bounds match `bad_coordinates` in `data_health_report()`; change both.
- **Mirrored in cartoTacoMenuExtract**, keep in sync: spec name matching (`src/spec_tables.py`) and `description_hash()` (`src/similarity.py`).
- **Curated data** (salsa styles, sightings) is edited on prod; staging is re-seeded from it.
- **Time**: opening hours are on Tucson's clock (`src/lib/hours.js`), never the browser's.
- **Concierge**: bump `PROMPT_VERSION` on any prompt wording change.
- **Analytics**: identify by Supabase uuid, never email. New events go in the store function, not the component.

## Where to read more

Read the matching section before changing that area:

- `docs/ARCHITECTURE.md` - stores, mapping, search, AI concierge, utilities, components, routes, filters, tests
- `docs/DATABASE.md` - tables, migration history, data health, similarity, salsa atlas
- `docs/DEPLOYMENT.md` - branch flow, CI/CD, migrations, secrets, rollback
- `docs/MONITORING.md` - PostHog events and dashboard
- `docs/AI_CONCIERGE_PLAN.md` - concierge design and deviations
- `docs/USER_SUBMISSIONS.md`, `docs/UNVETTED_SPOTS_PLAN.md`, `docs/IMPROVEMENTS.md`

Update the doc, not this file, when a feature changes.
