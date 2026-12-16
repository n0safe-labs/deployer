-- 0306_retention_dry_run_trigger.sql
-- G08: retention enforcement runs can be explicit dry runs, recorded with their
-- own trigger value so a dry run is distinguishable from a real scheduled or
-- manual enforcement in the ledger.

ALTER TABLE "retention_enforcement_runs"
    DROP CONSTRAINT IF EXISTS "retention_enforcement_runs_trigger_check";
--> statement-breakpoint

ALTER TABLE "retention_enforcement_runs"
    ADD CONSTRAINT "retention_enforcement_runs_trigger_check"
    CHECK ("trigger" IN ('scheduled', 'manual', 'dry_run'));
