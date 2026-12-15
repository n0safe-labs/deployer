-- 0257_retention_scope_expansion.sql
-- F07: retention scopes for metrics, runtime activity, request events and log
-- drain deliveries; exact hour retention for metric raw samples; degraded runs
-- and the not_checked list they report.
--
-- The tables were created by migration 0137. Conditional ADD COLUMN and
-- DROP/ADD CONSTRAINT keep this migration safe to re-run.

ALTER TABLE "retention_policies"
    ADD COLUMN IF NOT EXISTS "retention_hours" integer;
--> statement-breakpoint

ALTER TABLE "retention_policies"
    DROP CONSTRAINT IF EXISTS "retention_policies_scope_check";
--> statement-breakpoint

ALTER TABLE "retention_policies"
    ADD CONSTRAINT "retention_policies_scope_check"
    CHECK ("scope" IN (
        'platform_audit',
        'auth_audit',
        'runtime_logs',
        'metric_samples',
        'metric_rollups',
        'docker_activity',
        'request_events',
        'log_drain_deliveries'
    ));
--> statement-breakpoint

ALTER TABLE "retention_policies"
    DROP CONSTRAINT IF EXISTS "retention_policies_retention_hours_check";
--> statement-breakpoint

ALTER TABLE "retention_policies"
    ADD CONSTRAINT "retention_policies_retention_hours_check"
    CHECK ("retention_hours" IS NULL OR "retention_hours" > 0);
--> statement-breakpoint

ALTER TABLE "retention_enforcement_runs"
    ADD COLUMN IF NOT EXISTS "not_checked" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint

ALTER TABLE "retention_enforcement_runs"
    DROP CONSTRAINT IF EXISTS "retention_enforcement_runs_scope_check";
--> statement-breakpoint

ALTER TABLE "retention_enforcement_runs"
    ADD CONSTRAINT "retention_enforcement_runs_scope_check"
    CHECK ("scope" IN (
        'platform_audit',
        'auth_audit',
        'runtime_logs',
        'metric_samples',
        'metric_rollups',
        'docker_activity',
        'request_events',
        'log_drain_deliveries'
    ));
--> statement-breakpoint

ALTER TABLE "retention_enforcement_runs"
    DROP CONSTRAINT IF EXISTS "retention_enforcement_runs_status_check";
--> statement-breakpoint

ALTER TABLE "retention_enforcement_runs"
    ADD CONSTRAINT "retention_enforcement_runs_status_check"
    CHECK ("status" IN ('succeeded', 'failed', 'partial', 'degraded'));
