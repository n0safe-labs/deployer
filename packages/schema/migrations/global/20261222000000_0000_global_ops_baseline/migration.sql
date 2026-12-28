-- 0000_global_ops_baseline.sql
-- Authoritative fresh-install baseline for the platform-global Postgres
-- database. It holds ONLY the durable ops job queue (jobs service): queued jobs
-- with leases, dead-letter rows for replay, and recurring schedule definitions.
-- Every service/domain table lives in migrations/services/<service>.
--
-- Idempotent: a restored volume can re-run this. No drizzle journal is written;
-- the runtime migrator reads this folder.

DO $$
BEGIN
    CREATE TYPE "job_queue_status" AS ENUM (
        'queued', 'running', 'succeeded', 'failed', 'cancelled', 'dead_lettered'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END
$$;
--> statement-breakpoint

DO $$
BEGIN
    CREATE TYPE "job_queue_dead_letter_reason" AS ENUM (
        'max_attempts_exceeded', 'non_retryable', 'expired', 'manual', 'poison_payload'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END
$$;
--> statement-breakpoint

DO $$
BEGIN
    CREATE TYPE "job_queue_schedule_kind" AS ENUM (
        'interval', 'cron'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END
$$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "job_queue_jobs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "queue" text NOT NULL,
    "kind" text NOT NULL,
    "status" "job_queue_status" DEFAULT 'queued' NOT NULL,
    "idempotency_key" text NOT NULL,
    "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "priority" integer DEFAULT 0 NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "max_attempts" integer DEFAULT 5 NOT NULL,
    "available_at" timestamp with time zone DEFAULT now() NOT NULL,
    "worker_id" text,
    "lock_token" text,
    "lease_expires_at" timestamp with time zone,
    "last_heartbeat_at" timestamp with time zone,
    "started_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "last_error" text,
    "result" jsonb,
    "schedule_id" uuid,
    "scheduled_for" timestamp with time zone,
    "metadata" jsonb,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "job_queue_jobs_queue_idempotency_key_uq"
    ON "job_queue_jobs" USING btree ("queue", "idempotency_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "job_queue_jobs_claim_idx"
    ON "job_queue_jobs" USING btree ("queue", "status", "available_at", "priority", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "job_queue_jobs_lease_idx"
    ON "job_queue_jobs" USING btree ("status", "lease_expires_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "job_queue_jobs_queue_status_created_idx"
    ON "job_queue_jobs" USING btree ("queue", "status", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "job_queue_dead_letters" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "job_id" uuid NOT NULL,
    "queue" text NOT NULL,
    "kind" text NOT NULL,
    "payload" jsonb NOT NULL,
    "reason" "job_queue_dead_letter_reason" NOT NULL,
    "attempts" integer NOT NULL,
    "max_attempts" integer NOT NULL,
    "last_error" text,
    "moved_at" timestamp with time zone DEFAULT now() NOT NULL,
    "replay_count" integer DEFAULT 0 NOT NULL,
    "last_replay_at" timestamp with time zone,
    "metadata" jsonb
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "job_queue_dead_letters_queue_moved_idx"
    ON "job_queue_dead_letters" USING btree ("queue", "moved_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "job_queue_schedules" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "queue" text NOT NULL,
    "name" text NOT NULL,
    "kind" text NOT NULL,
    "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "schedule_kind" "job_queue_schedule_kind" NOT NULL,
    "expression" text NOT NULL,
    "timezone" text DEFAULT 'UTC' NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "next_run_at" timestamp with time zone NOT NULL,
    "last_run_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "job_queue_schedules_queue_name_uq"
    ON "job_queue_schedules" USING btree ("queue", "name");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "job_queue_schedules_enabled_next_run_idx"
    ON "job_queue_schedules" USING btree ("enabled", "next_run_at");
