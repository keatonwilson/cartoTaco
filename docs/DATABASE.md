# Database

Schema, migrations, data health, similarity and the salsa atlas.

## Database Architecture

The application uses Supabase with a critical performance optimization:

### Primary Data Source
- **`sites_complete` view**: Optimized database view that joins all site-related tables (sites, descriptions, menu, hours, salsa, protein) in a single query, providing 60-70% faster load times
- Data is fetched once on app initialization in `stores.js` via `fetchSiteData()`

### Supporting Tables
- `item_spec`, `protein_spec`, `salsa_spec` - Specialty item information
- `summaries` - Dropped in migration 019 (summary stats now computed client-side from `processedTacoData`)
- `salsa_styles` / `site_salsas` - Salsa catalog and spot↔salsa links (see Salsa Atlas below)

### Running Migrations
Migrations live in `supabase/migrations/` as `<timestamp>_<NNN>_<name>.sql` and are
applied by CI on merge to `staging`, then to `main` (see Workflow above and
`docs/DEPLOYMENT.md`). Never paste SQL into the Supabase editor.

New migration: `supabase migration new <name>` (real timestamp, sorts after the
backfilled `20200101…` ones). The `NNN_` in the name is the historical number kept
for readability; the timestamp is what the CLI orders by.

Historical order, as originally applied:
1. `002_add_contact_and_social_fields.sql` - Adds contact/social fields
2. `001_create_sites_view.sql` - Creates the `sites_complete` view
3. `003_create_profiles_table.sql` - Creates user profiles table with RLS policies (requires Supabase Auth)
4. `004_create_location_submissions.sql` - Creates location_submissions table for user submissions with RLS policies
5. `005_create_favorites_table.sql` - Creates user_favorites table with RLS policies
6. `006_enable_rls_public_tables.sql` - Enables RLS on public data tables (sites, descriptions, menu, hours, salsa, protein, summaries, specs) with read-only access policies
7. `007_add_created_at_to_sites.sql` - Adds created_at timestamp to sites table
8. `008_update_sites_complete_view.sql` - Updates view to include created_at field
9. `009_add_spec_fk_columns.sql` - Adds foreign key columns for specialty items
10. `010_update_sites_complete_view.sql` - Updates view again (spec-related)
11. `011_remove_spec_text_cols_from_view.sql` - Removes text columns, keeps FK references
12. `012_drop_specialty_item_id_4.sql` - Removes specific specialty item record
13. `013_add_burro_perc_to_view.sql` - Adds missing burro_perc to view (fixes burritos not showing in radar chart)
14. `014_add_foreign_key_constraints.sql` - Adds FK constraints on est_id for child tables (run orphan checks first)
15. `015_add_est_id_indexes.sql` - Adds indexes on est_id join columns and spec FK columns
16. `016_view_naming_cleanup.sql` - Aliases burro→burrito in view, removes unused site fields (contact, lat_2, lon_2, days_loc_2)
17. `017_drop_legacy_spec_text_columns.sql` - Drops legacy text columns (specialty_item_N, protein_spec_N, salsa_spec_N) replaced by FK columns
18. `018_rename_spec_fk_columns.sql` - Renames spec FK columns to consistent spec_id_N pattern, rebuilds view
19. `019_drop_summaries_table.sql` - Drops the unused summaries table (stats now computed client-side)
20. `020_drop_unused_sites_columns.sql` - Drops unused columns from sites table (contact, lat_2, lon_2, days_loc_2)
21. `021_create_group_sessions.sql` - Creates `group_sessions` table for Taco Summit feature (id, creator_token, site_ids, title, closed_at) with open RLS policies
22. `022_create_group_votes.sql` - Creates `group_votes` table for ranked-choice ballots (session_id, voter_token, est_id, rank) with unique constraint and index
23. `023_add_snacks_menu_type.sql` - Adds snacks as a menu type
24. `024_enable_rls_staging_extractions.sql` - Enables RLS on staging_extractions table (admin data-entry helper app); authenticated users get SELECT/INSERT/UPDATE, anonymous blocked
25. `025_fix_sites_complete_security_invoker.sql` - Fixes SECURITY DEFINER warning on sites_complete view by setting security_invoker = true (PostgreSQL 15+)
26. `026_add_quesadilla_to_view.sql` - Adds quesadilla_yes/quesadilla_perc to sites_complete view (columns already exist in menu table)
27. `027_create_vibe_votes.sql` - Creates `vibe_votes` table for the anti-review feature (binary emoji votes across four dimensions: heat_legit, authentic, value, vibe). Public SELECT for aggregate counts; INSERT/DELETE gated on `auth.uid() = user_id`
28. `028_extend_profiles.sql` - Adds `username` (UNIQUE slug, `[a-z0-9_]{3,20}`) and `bio` (≤280 chars) to `profiles`; updates the signup trigger to auto-generate a unique username from the email local-part; backfills existing rows; opens SELECT to anon/authenticated for `/u/[username]` browsing
29. `029_create_avatars_bucket.sql` - Creates the `avatars` Storage bucket (public-read, 1 MB cap, image/* mime types) and RLS on `storage.objects` so users can only write to their own folder (`avatars/<user_id>/`)
30. `030_add_vetting_status_to_sites.sql` - Adds `vetting_status` ('vetted'/'pending'), `source`, `source_url`, `scraped_at`, `vetted_at` to `sites` for the unvetted-spots feature; adds ON DELETE CASCADE FKs from `user_favorites`/`vibe_votes` to `sites` (with orphan cleanup) so retracting a pending spot is safe
31. `031_add_vetting_status_to_view.sql` - Rebuilds `sites_complete` view exposing `vetting_status`/`source`/`source_url` in the site jsonb
32. `032_add_closed_at_to_sites.sql` - Adds nullable `closed_at` to `sites` (NULL = open) for the closed-spots feature; partial index on closed rows
33. `033_add_closed_at_to_view.sql` - Rebuilds `sites_complete` view exposing `closed_at` in the site jsonb
34. `034_spec_link_healing.sql` - Self-healing specialty links + data health report (see Data Health below); backfills existing rows on apply
35. `035_widen_tucson_bounds.sql` - Widens the `bad_coordinates` box south to 31.8 so Green Valley is in scope
36. `036_create_salsa_styles.sql` - Salsa Atlas backend: `salsa_styles` catalog (ingredients, history, palette of hex codes, optional photo), `site_salsas` join table (per-spot heat/house name/note, no cap), `sync_site_salsas()` trigger, `salsas` storage bucket, and the seed of ~20 styles
37. `037_add_salsa_styles_to_view.sql` - Rebuilds `sites_complete` exposing `salsa.styles` (`[{slug, name, color, heat, house_name, note}]` plus the style's flavour scores, so the taste profile can match on them)
38. `038_create_user_favorite_salsas.sql` - `user_favorite_salsas` (user_id, style_id) with own-rows-only RLS, for favouriting salsas from the atlas
39. `039_salsa_field_sightings.sql` - Field sightings and draft styles: `site_salsas` gains `photo_url`/`palette`/`observed_at` (written by cartoTacoMenuExtract's Salsa Field Notes page) and `synced` (backfilled true for links to keyed styles); `salsa_styles` gains `status` (`draft`/`published`, public reads see published only); `sync_site_salsas()` now removes only links it created and keeps those carrying curated data; view exposes the sighting fields
40. `040_ai_usage.sql` - `ai_usage` (user_id, Tucson day, requests, tokens, escalations, cost_usd) with own-rows SELECT, and SECURITY DEFINER `record_ai_usage(...)` (authenticated only; adds to the caller's row, negatives clamped) for the concierge's per-user daily budget
41. `041_fix_salsa_resync_safeupdate.sql` - `resync_site_salsas_on_style_change()` gains `WHERE true`: pg_safeupdate rejected its bare `UPDATE public.salsa`, so inserting a `salsa_styles` row through the API (a new style from Salsa Field Notes) failed
42. `042_create_site_similarity.sql` - Description similarity (see below): `site_similarity` (every pair, `est_id_a < est_id_b`, cosine `score`; public SELECT), `site_similarity_sources` (per-spot `source_hash`/`model`, service role only), `description_hash()`, the atomic `replace_site_similarity(model, sources, pairs)` RPC, and a `similarity_stale` check in `data_health_report()`

### Data Health (self-healing)
Migration 034 makes the database repair specialty links itself. Cards only show specials whose `spec_id_N` FK is set; cartoTacoMenuExtract promotion writes the spec *name* into `specialty_item_N` / `protein_spec_N` / `salsa_spec_N` (re-added by that repo's migration 009 after 017 dropped them, so they exist in production) and links the id.
- `normalize_spec_name()` / `resolve_spec_id()` - one matching rule (lowercase, trimmed, collapsed whitespace; link only on exactly one match). Mirrored in cartoTacoMenuExtract `src/spec_tables.py`; keep them in sync
- BEFORE INSERT/UPDATE triggers on `menu`/`protein`/`salsa` fill an empty `spec_id_N` from its name slot; AFTER triggers on the spec tables run `heal_spec_links()` so creating/renaming a spec back-links existing spots. Healing only fills empty links, never overwrites or clears one. To unlink a special, clear its name slot too, or the trigger re-links it
- `heal_log` - every automatic fix (service role only)
- `data_health_report()` - read-only checks needing a human (unlinked/ambiguous specs, yes-vs-share mismatches, missing child rows/heat, bad coordinates, half-set hours, duplicate spots, stale pending/staging, stale description similarity); severities `error`/`warn`/`info`
- `.github/workflows/data-health.yml` - nightly sweep + report into the job summary (uses `SUPABASE_DB_URL_PROD`); the same report is browsable in cartoTacoMenuExtract's Data Health page
- `.github/workflows/schema-parity.yml` - manual `pg_dump` diff of the prod and staging `public` schemas; catches hand-edits in the Supabase editor that leave no migration-history row. Staging legitimately runs ahead of prod mid-release, so a failure means "look at this", not "broken"
- All functions are revoked from `anon`/`authenticated`

### Description Similarity
Migration 042. cartoTacoMenuExtract's `src/similarity.py` (`python3 -m src.similarity`, or the Data Health page) embeds each spot's hand-written short + long descriptions, with the spot's own name and street address taken out, and writes every pairwise cosine score through `replace_site_similarity()`, which replaces the whole matrix in one transaction. Only the scores reach the database; there's no pgvector. With ~30 spots it's a few hundred rows, so the app fetches it all.
- `description_hash(short, long)` = md5 of `short || '\n' || long` (NULL as ''). Mirrored by `description_hash()` in that repo's `src/similarity.py`; keep them in sync
- `similarity_stale` (data health) flags spots whose descriptions changed since the last run, or that have no scores yet. Re-run the script; it always recomputes everything
- Raw scores from one author's prose sit in a narrow band, so nothing shows them as a percentage. See `similarity.js` below

### Salsa Atlas (salsa catalog)
Migrations 036/037/039. `salsa_styles` is the catalog behind `/salsa`; `site_salsas` says which spot serves which style.
- A style is tied to legacy data by `variety_key` (`verde` → `salsa.verde_yes`) or `spec_id` (→ `salsa_spec`). Styles with neither are hand-curated
- The `salsa` row is still what cartoTacoMenuExtract writes. `sync_site_salsas()` (AFTER trigger on `salsa`) adds `site_salsas` rows for keyed styles (marked `synced`) and removes only synced rows the salsa row no longer implies, and only while they carry no curated data (sighting photo/palette/date or a hand-set `heat`/`house_name`/`note`). Hand-made links (`synced = false`) are never touched. To add a salsa to a spot that has no boolean or spec for it, insert the `site_salsas` row directly
- Inserting or re-keying a style re-syncs every spot (statement trigger on `salsa_styles`), so a new keyed style picks up existing spots by itself
- `smoke`/`acid`/`sweet`/`chunk`/`rich` are 0–10 flavour scores (editorial estimates). With typical heat they are the six `AXES` in `src/lib/salsa.js`: they place a salsa on `SalsaMap` and `neighbours()` ranks relatives by distance across them
- `region` is a coarse bucket (`north`/`west`/`central`/`south`/`everywhere`) used only to cluster the atlas; `origin` is the display text
- `palette` is 3–5 lowercase hex codes, first one definitive (CHECK-enforced). Any palette colour can become a page background; `inkFor()` picks black or white text, and `salsa.test.js` asserts 4.5:1 against every seeded colour
- Curation happens in cartoTacoMenuExtract's Salsa Field Notes page (service role): the Sightings tab turns a photo with a grey card into a `site_salsas` sighting (photo, white-balanced palette, date); the Catalog tab edits a style's text, ingredients, flavour scores, palette, hero photo (`img_url` + `img_credit`) and `status`. New styles start as drafts, hidden from the public API (and from the view, which is security_invoker) until published. Until a style has a photo, `SalsaArt.svelte` draws a bowl from the palette
- Curation happens on **prod**; `seed-staging.yml` copies `salsa_styles` and `site_salsas` from prod into staging like the other content tables (staging's salsa favourites are kept, re-pointed by slug). Curating on staging is wasted: the next seed replaces it
- The 036 seed is only the starting text; edits made in Field Notes live in the database, not in migrations
- A link with a `photo_url` or `observed_at` is a sighting (`isSighting()` in `src/lib/salsa.js`). A salsa's page lists "Seen here" (with the visit date) apart from "Listed on the menu survey"; hex counts still count every link

### Schema Management
- **`schema/sites_complete_view.sql`** is the single source of truth for the `sites_complete` view definition
- Any migration that rebuilds the view should copy from this canonical file
- See `schema/README.md` for full workflow
