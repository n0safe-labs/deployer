-- 0317_schedule_placement_runbook_handlers.sql
-- G10 feature 5: schedule placement (Kubernetes/Nomad), runbook action kinds
-- (`approval`, `wait`) and action-scoped approvals.
--
-- ── WHY A JSONB PLACEMENT COLUMN ────────────────────────────────────────────
-- A schedule keeps the existing Docker/Swarm path by default; operators may
-- instead place it on Kubernetes or Nomad. The typed shape is validated at the
-- contract boundary and stored verbatim, so a future provider needs no column
-- rewrite. Existing rows default to `{"provider":"docker"}`.
--
-- ── WHY ACTION-LEVEL APPROVALS REUSE runbook_approvals ─────────────────────
-- An `approval` action gates a single step in the middle of a run. The existing
-- table already carries approvers, expiry, decisions and events; a nullable
-- `action_run_id` distinguishes a step gate from the run-level gate, and the
-- replaced unique indexes keep at most one run-level approval per run and one
-- approval per action run.
--
-- ── WHY THE KIND CHECK IS DROPPED AND RE-ADDED ─────────────────────────────
-- `runbook_actions_kind_check` is a named text CHECK. Widening the vocabulary
-- means replacing it by name without a type rewrite; a repeated migration run
-- stays safe because the constraint is dropped first.

ALTER TABLE "service_schedules"
    ADD COLUMN IF NOT EXISTS "placement" jsonb NOT NULL DEFAULT '{"provider":"docker"}'::jsonb;
--> statement-breakpoint

ALTER TABLE "runbook_actions"
    DROP CONSTRAINT IF EXISTS "runbook_actions_kind_check";
--> statement-breakpoint

ALTER TABLE "runbook_actions"
    ADD CONSTRAINT "runbook_actions_kind_check"
    CHECK ("kind" IN ('restart', 'redeploy', 'scale', 'rollback', 'run_command', 'webhook', 'approval', 'wait'));
--> statement-breakpoint

ALTER TABLE "runbook_approvals"
    ADD COLUMN IF NOT EXISTS "action_run_id" uuid;
--> statement-breakpoint

ALTER TABLE "runbook_approvals"
    DROP CONSTRAINT IF EXISTS "runbook_approvals_action_run_id_fk";
--> statement-breakpoint

ALTER TABLE "runbook_approvals"
    ADD CONSTRAINT "runbook_approvals_action_run_id_fk"
    FOREIGN KEY ("action_run_id") REFERENCES "runbook_action_runs"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

DROP INDEX IF EXISTS "runbook_approvals_run_uq";
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runbook_approvals_run_uq"
    ON "runbook_approvals" ("run_id")
    WHERE "action_run_id" IS NULL;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runbook_action_approvals_action_run_uq"
    ON "runbook_approvals" ("action_run_id")
    WHERE "action_run_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runbook_approvals_action_run_idx"
    ON "runbook_approvals" ("action_run_id")
    WHERE "action_run_id" IS NOT NULL;
