-- Multi-step schedules (Affluences CronWorkflows with 3–4 templates).
-- A schedule may carry ordered steps instead of a single command; a run records one
-- result per step. Existing single-command rows keep `command` and leave `steps` null.

ALTER TABLE "service_schedules" ADD COLUMN IF NOT EXISTS "steps" jsonb;
ALTER TABLE "service_schedules" ALTER COLUMN "command" DROP NOT NULL;
ALTER TABLE "service_schedule_runs" ADD COLUMN IF NOT EXISTS "step_results" jsonb;
