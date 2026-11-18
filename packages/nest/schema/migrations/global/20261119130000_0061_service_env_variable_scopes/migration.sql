-- PROJ-025: per-variable build vs runtime scope for a service's environment.
-- `{ KEY: "build" | "runtime" | "both" }`; an absent key is `runtime`, so the
-- column stays NULL for every existing service (no backfill, no behaviour change).
-- Key names only — a value never lives here.
ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "environment_variable_scopes" jsonb;
