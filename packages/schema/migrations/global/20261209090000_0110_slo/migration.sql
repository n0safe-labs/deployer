-- 0110_slo.sql
-- OBS-042 / ARCH-065: per-environment probe history and the service/project SLO
-- windows read one service (or environment) over a time range. The existing
-- service_id/checked_at index cannot serve the environment predicate, so add
-- the two composite shapes the BFF and fleet queries use.
CREATE INDEX IF NOT EXISTS "health_checks_service_environment_checked_idx"
    ON "health_checks" ("service_id", "environment_id", "checked_at");
CREATE INDEX IF NOT EXISTS "health_checks_environment_checked_idx"
    ON "health_checks" ("environment_id", "checked_at");
