-- 0161_build_attempts.sql
-- C05: the build ATTEMPT ledger — one row per builder run.
--
-- A deployment row answers "what was deployed"; this table answers "which
-- builder ran, how it was reached, what it built and how it ended". A failed
-- row names the pipeline stage, the exit code when a process ran, and a
-- bounded redacted log tail. `unavailable` is a terminal REFUSAL (missing
-- toolchain, unreachable remote build server), never a failed build and never
-- a fake image.
--
-- `deployment_id`/`service_id` are SET NULL: deleting the deployment or the
-- service must not erase the build history. `project_id` is a plain uuid (the
-- project row is owned by another tier and is not a foreign key here).
--
-- Every object is created conditionally, so a restored volume that kept the
-- DDL but lost the journal can re-run this safely.

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'build_attempt_state') THEN
        CREATE TYPE "build_attempt_state" AS ENUM (
            'queued',
            'running',
            'succeeded',
            'failed',
            'cancelled',
            'unavailable'
        );
    END IF;
END
$$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "build_attempts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "deployment_id" uuid,
    "service_id" uuid,
    "project_id" uuid,
    "builder" text NOT NULL,
    "builder_requested" text,
    "builder_reason" text,
    "state" "build_attempt_state" DEFAULT 'queued' NOT NULL,
    "execution_mode" text DEFAULT 'local' NOT NULL,
    "runner_name" text,
    "source_ref" text,
    "image" text,
    "image_digest" text,
    "failure_stage" text,
    "failure_exit_code" integer,
    "failure_reason" text,
    "failure_log_tail" text,
    "last_log_seq" integer,
    "started_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "duration_ms" integer,
    "metadata" jsonb,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'build_attempts_deployment_id_deployments_id_fk'
    ) THEN
        ALTER TABLE "build_attempts"
            ADD CONSTRAINT "build_attempts_deployment_id_deployments_id_fk"
            FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id")
            ON DELETE SET NULL ON UPDATE NO ACTION;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'build_attempts_service_id_services_id_fk'
    ) THEN
        ALTER TABLE "build_attempts"
            ADD CONSTRAINT "build_attempts_service_id_services_id_fk"
            FOREIGN KEY ("service_id") REFERENCES "services"("id")
            ON DELETE SET NULL ON UPDATE NO ACTION;
    END IF;
END
$$;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "build_attempts_project_created_idx"
    ON "build_attempts" USING btree ("project_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "build_attempts_service_created_idx"
    ON "build_attempts" USING btree ("service_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "build_attempts_deployment_created_idx"
    ON "build_attempts" USING btree ("deployment_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "build_attempts_state_created_idx"
    ON "build_attempts" USING btree ("state", "created_at");
