-- PROJ-021: per-key "last changed by/at" for a service's SECRET environment
-- variables. Key names, an ISO timestamp and a user id only — no values.
-- Additive; services written before this column simply have no audit entry.
ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "environment_variables_audit" jsonb;
