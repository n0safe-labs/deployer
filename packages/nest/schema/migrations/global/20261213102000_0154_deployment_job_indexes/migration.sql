-- 0154_deployment_job_indexes.sql
-- C02: the attempt-ledger read and claim indexes.
--
-- `deployment_jobs_deployment_created_idx` serves the attempt history of one
-- deployment. The two `(status, …)` indexes mirror the queue's claim/lease
-- shapes so a future sweep can find live or expired attempts without a scan.
-- `idempotency_key` is deliberately NOT unique: one queue key legitimately has
-- one row per attempt. `attempt_key` IS unique: it names exactly one claim.
--
-- Idempotent like the table migration; a restored volume can re-run this.

CREATE INDEX IF NOT EXISTS "deployment_jobs_deployment_created_idx"
    ON "deployment_jobs" USING btree ("deployment_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "deployment_jobs_status_available_idx"
    ON "deployment_jobs" USING btree ("status", "available_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "deployment_jobs_status_lease_idx"
    ON "deployment_jobs" USING btree ("status", "lease_expires_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "deployment_jobs_idempotency_key_idx"
    ON "deployment_jobs" USING btree ("idempotency_key");
--> statement-breakpoint

-- The ledger's heartbeat/complete/cancel/expire address one attempt by its
-- queue job id; without this the per-heartbeat update would scan the history.
CREATE INDEX IF NOT EXISTS "deployment_jobs_queue_job_idx"
    ON "deployment_jobs" USING btree ("queue_job_id");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "deployment_jobs_attempt_key_uidx"
    ON "deployment_jobs" USING btree ("attempt_key");
