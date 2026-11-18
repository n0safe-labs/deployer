-- PROJ-042/PROJ-043: replicas and restart policy become persisted service fields.
-- Additive: every existing service keeps the previous runtime behaviour (1 replica,
-- the runner's own restart policy) because the defaults below are that behaviour.
ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "replicas" integer NOT NULL DEFAULT 1;

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "restart_policy" jsonb;
