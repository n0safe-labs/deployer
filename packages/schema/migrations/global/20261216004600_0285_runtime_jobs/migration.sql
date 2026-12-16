-- 0285_runtime_jobs.sql
-- G04: runtime jobs, job attempts and one-shot tasks, plus a NOTIFY trigger so
-- server-side waiters can await job changes without polling.

CREATE TABLE IF NOT EXISTS "runtime_jobs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "node_id" text,
    "name" text NOT NULL,
    "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "idempotency_key" text,
    "status" text DEFAULT 'queued' NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "max_attempts" integer DEFAULT 3 NOT NULL,
    "timeout_ms" integer DEFAULT 30000 NOT NULL,
    "ttl_seconds" integer DEFAULT 3600 NOT NULL,
    "run_at" timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamp with time zone,
    "heartbeat_at" timestamp with time zone,
    "result" jsonb,
    "error" text,
    "cancelled_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_jobs_status_check"
        CHECK ("status" IN ('queued', 'leased', 'completed', 'failed', 'cancelled')),
    CONSTRAINT "runtime_jobs_attempts_check"
        CHECK ("attempts" >= 0 AND "max_attempts" >= 1),
    CONSTRAINT "runtime_jobs_limits_check"
        CHECK ("timeout_ms" > 0 AND "ttl_seconds" > 0),
    CONSTRAINT "runtime_jobs_name_check"
        CHECK (char_length("name") BETWEEN 1 AND 128)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_jobs_idempotency_uidx"
    ON "runtime_jobs" ("organization_id", "service_id", "deployment_id", "idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_jobs_scope_status_idx"
    ON "runtime_jobs" ("organization_id", "service_id", "deployment_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_jobs_claim_idx"
    ON "runtime_jobs" ("status", "run_at", "lease_expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_jobs_status_expires_idx"
    ON "runtime_jobs" ("status", "expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_jobs_lease_idx"
    ON "runtime_jobs" ("status", "lease_expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_job_attempts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "job_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "attempt_number" integer NOT NULL,
    "worker_id" text NOT NULL,
    "status" text DEFAULT 'leased' NOT NULL,
    "leased_at" timestamp with time zone DEFAULT now() NOT NULL,
    "heartbeat_at" timestamp with time zone,
    "lease_expires_at" timestamp with time zone NOT NULL,
    "finished_at" timestamp with time zone,
    "result" jsonb,
    "error" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_job_attempts_status_check"
        CHECK ("status" IN ('leased', 'completed', 'failed', 'expired', 'stale')),
    CONSTRAINT "runtime_job_attempts_number_check"
        CHECK ("attempt_number" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_job_attempts_job_attempt_uidx"
    ON "runtime_job_attempts" ("job_id", "attempt_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_job_attempts_job_idx"
    ON "runtime_job_attempts" ("job_id", "attempt_number" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_job_attempts_worker_status_idx"
    ON "runtime_job_attempts" ("worker_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_job_attempts_status_lease_idx"
    ON "runtime_job_attempts" ("status", "lease_expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_tasks" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "node_id" text,
    "image" text NOT NULL,
    "image_digest" text,
    "command" jsonb NOT NULL,
    "command_digest" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "exit_code" integer,
    "output" text,
    "output_truncated" boolean DEFAULT false NOT NULL,
    "timed_out" boolean DEFAULT false NOT NULL,
    "timeout_ms" integer NOT NULL,
    "ttl_seconds" integer NOT NULL,
    "max_output_bytes" integer NOT NULL,
    "container_id" text,
    "error" text,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_tasks_status_check"
        CHECK ("status" IN ('pending', 'running', 'succeeded', 'failed', 'timed_out', 'cancelled')),
    CONSTRAINT "runtime_app_tasks_limits_check"
        CHECK ("timeout_ms" > 0 AND "ttl_seconds" > 0 AND "max_output_bytes" > 0)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_app_tasks_scope_status_idx"
    ON "runtime_app_tasks" ("organization_id", "service_id", "deployment_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_tasks_scope_created_idx"
    ON "runtime_app_tasks" ("organization_id", "service_id", "deployment_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_tasks_status_expires_idx"
    ON "runtime_app_tasks" ("status", "expires_at");
--> statement-breakpoint

CREATE OR REPLACE FUNCTION deployer_notify_runtime_jobs_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_notify('deployer_runtime_jobs_changes', TG_TABLE_NAME);
    RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS runtime_jobs_change_notify ON "runtime_jobs";
--> statement-breakpoint
CREATE TRIGGER runtime_jobs_change_notify
    AFTER INSERT OR UPDATE OR DELETE ON "runtime_jobs"
    FOR EACH STATEMENT
    EXECUTE FUNCTION deployer_notify_runtime_jobs_change();
