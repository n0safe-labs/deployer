-- 0098_service_health_monitoring.sql
-- OBS-030: health_checks records the environment a probe observed (null = service-scoped today)
-- and gets the composite index the history/uptime reads need.
ALTER TABLE "health_checks"
    ADD COLUMN IF NOT EXISTS "environment_id" uuid REFERENCES "environments"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "health_checks_service_checked_at_idx"
    ON "health_checks" ("service_id", "checked_at" DESC);
