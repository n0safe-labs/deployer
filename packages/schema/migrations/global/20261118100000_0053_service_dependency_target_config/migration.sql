-- PROJ-164: per-edge dependency target policy (shared/staging/isolated/
-- ephemeral/external) plus link/seed/lifecycle config.
--
-- ── WHAT ──────────────────────────────────────────────────────────────────
-- `service_dependencies.target_config` (jsonb, NOT NULL, default '{}'):
--   { mode, environment, link, seed, lifecycle }
--
-- ── WHY PER EDGE, NOT PER SERVICE ─────────────────────────────────────────
-- The same service can be shared from one consumer and isolated from another
-- (a preview of `web` reuses the staging db, while a preview of `api` gets an
-- isolated copy). Storing the policy on the service would make one consumer's
-- choice silently change every other edge.
--
-- ── BACKFILL ──────────────────────────────────────────────────────────────
-- Existing rows keep `{}`. The application reads an empty document as the
-- pre-164 behaviour (`mode: 'shared'`, no link injection), so no row changes
-- meaning on deploy: this migration is additive only.
ALTER TABLE "service_dependencies"
    ADD COLUMN IF NOT EXISTS "target_config" jsonb NOT NULL DEFAULT '{}'::jsonb;
