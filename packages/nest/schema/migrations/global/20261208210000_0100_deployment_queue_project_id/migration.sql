-- 0100_deployment_queue_project_id.sql
-- The queue's per-project concurrency check counted live jobs by reading
-- `payload->>'projectId'`, which no index can serve. Lift the project id into
-- its own column, backfill it from the payloads already queued, and index the
-- (project_id, status) pair the count filters on.
--
-- `project_id` stays nullable: a payload without a project id (an internal
-- housekeeping job) is legitimate, and a unique key is still the enqueue
-- contract, not this column.

ALTER TABLE "deployment_queue_jobs" ADD COLUMN IF NOT EXISTS "project_id" uuid;--> statement-breakpoint
UPDATE "deployment_queue_jobs"
    SET "project_id" = NULLIF("payload"->>'projectId', '')::uuid
    WHERE "project_id" IS NULL
      AND NULLIF("payload"->>'projectId', '') IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deployment_queue_jobs_project_status_idx"
    ON "deployment_queue_jobs" ("project_id", "status");
