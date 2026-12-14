-- 0205_onboarding_indexes.sql
-- D09: the remaining constraints and indexes for onboarding (0203/0204).
-- See packages/schema/src/global/platform/onboarding-progress.ts and
-- health-sweep.ts, which declare the same objects.
--
-- ── WHY THE CONSISTENCY CHECKS LAND HERE ───────────────────────────────────
-- `completed_at` pinned to the `completed` status, and a sweep's
-- `finished_at` never before its `started_at`, are properties of the pair
-- of tables read together; keeping them in their own migration makes the
-- rule impossible to miss when reviewing either table's history.

ALTER TABLE "onboarding_progress"
    DROP CONSTRAINT IF EXISTS "onboarding_progress_completed_at_check";
--> statement-breakpoint

ALTER TABLE "onboarding_progress"
    ADD CONSTRAINT "onboarding_progress_completed_at_check"
    CHECK (
        ("status" = 'completed' AND "completed_at" IS NOT NULL)
        OR ("status" <> 'completed' AND "completed_at" IS NULL)
    );
--> statement-breakpoint

ALTER TABLE "health_sweep_runs"
    DROP CONSTRAINT IF EXISTS "health_sweep_runs_finished_check";
--> statement-breakpoint

ALTER TABLE "health_sweep_runs"
    ADD CONSTRAINT "health_sweep_runs_finished_check"
    CHECK ("finished_at" IS NULL OR "finished_at" >= "started_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "onboarding_progress_status_updated_idx"
    ON "onboarding_progress" ("status", "updated_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "onboarding_progress_project_idx"
    ON "onboarding_progress" ("project_id")
    WHERE "project_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "health_sweep_runs_overall_created_idx"
    ON "health_sweep_runs" ("overall", "created_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "health_sweep_runs_items_gin_idx"
    ON "health_sweep_runs" USING gin ("items");
