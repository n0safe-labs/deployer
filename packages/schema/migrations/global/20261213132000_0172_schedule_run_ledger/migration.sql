-- 0172_schedule_run_ledger.sql
-- C08: scheduled-task productization — pause state, missed-run policy, retry backoff,
-- the per-run attempt ledger and the bounded run log.
--
-- Idempotent like the neighbouring hand-written migrations: a restored volume can
-- re-run this. No drizzle journal is written; the runtime migrator reads this folder.

DO $$
BEGIN
    CREATE TYPE "schedule_run_log_stream" AS ENUM ('stdout', 'stderr', 'system');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END
$$;
--> statement-breakpoint

DO $$
BEGIN
    CREATE TYPE "schedule_run_attempt_status" AS ENUM (
        'running', 'success', 'failed', 'timeout', 'skipped'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END
$$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "schedule_run_logs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "run_id" uuid NOT NULL,
    "step_name" text DEFAULT 'command' NOT NULL,
    "attempt" integer DEFAULT 1 NOT NULL,
    "sequence" integer NOT NULL,
    "stream" "schedule_run_log_stream" NOT NULL,
    "chunk" text NOT NULL,
    "truncated" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'schedule_run_logs_run_id_service_schedule_runs_id_fk'
    ) THEN
        ALTER TABLE "schedule_run_logs"
            ADD CONSTRAINT "schedule_run_logs_run_id_service_schedule_runs_id_fk"
            FOREIGN KEY ("run_id") REFERENCES "service_schedule_runs"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
END
$$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "schedule_run_attempts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "run_id" uuid NOT NULL,
    "step_name" text DEFAULT 'command' NOT NULL,
    "attempt" integer NOT NULL,
    "status" "schedule_run_attempt_status" DEFAULT 'running' NOT NULL,
    "exit_code" integer,
    "container_id" text,
    "error" text,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'schedule_run_attempts_run_id_service_schedule_runs_id_fk'
    ) THEN
        ALTER TABLE "schedule_run_attempts"
            ADD CONSTRAINT "schedule_run_attempts_run_id_service_schedule_runs_id_fk"
            FOREIGN KEY ("run_id") REFERENCES "service_schedule_runs"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
END
$$;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "schedule_run_logs_run_sequence_uidx"
    ON "schedule_run_logs" USING btree ("run_id", "sequence");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "schedule_run_logs_run_sequence_idx"
    ON "schedule_run_logs" USING btree ("run_id", "sequence");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "schedule_run_attempts_run_step_attempt_uidx"
    ON "schedule_run_attempts" USING btree ("run_id", "step_name", "attempt");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "schedule_run_attempts_run_created_idx"
    ON "schedule_run_attempts" USING btree ("run_id", "created_at");
--> statement-breakpoint

ALTER TABLE "service_schedules"
    ADD COLUMN IF NOT EXISTS "paused_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "service_schedules"
    ADD COLUMN IF NOT EXISTS "paused_by" text;
--> statement-breakpoint

ALTER TABLE "service_schedules"
    ADD COLUMN IF NOT EXISTS "missed_run_policy" text DEFAULT 'run_once' NOT NULL;
--> statement-breakpoint

ALTER TABLE "service_schedules"
    ADD COLUMN IF NOT EXISTS "retry_backoff_seconds" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint

ALTER TABLE "service_schedule_runs"
    ADD COLUMN IF NOT EXISTS "actor" text;
--> statement-breakpoint

ALTER TABLE "service_schedule_runs"
    ADD COLUMN IF NOT EXISTS "scheduled_for" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "service_schedule_runs"
    ADD COLUMN IF NOT EXISTS "attempt" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint

ALTER TABLE "service_schedule_runs"
    ADD COLUMN IF NOT EXISTS "log_excerpt" text;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "service_schedule_runs_schedule_slot_uidx"
    ON "service_schedule_runs" USING btree ("schedule_id", "scheduled_for")
    WHERE "scheduled_for" IS NOT NULL;
