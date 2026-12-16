-- 0286_runtime_app_schedules.sql
-- G04: runtime-app schedules and schedule run history.

CREATE TABLE IF NOT EXISTS "runtime_app_schedules" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "kind" text NOT NULL,
    "expression" text NOT NULL,
    "timezone" text,
    "overlap" text DEFAULT 'skip' NOT NULL,
    "command" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "placement" text DEFAULT 'docker' NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    "paused_at" timestamp with time zone,
    "paused_by" text,
    "last_run_at" timestamp with time zone,
    "next_run_at" timestamp with time zone,
    "run_count" integer DEFAULT 0 NOT NULL,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_schedules_kind_check"
        CHECK ("kind" IN ('cron', 'interval')),
    CONSTRAINT "runtime_app_schedules_overlap_check"
        CHECK ("overlap" IN ('skip', 'allow', 'replace')),
    CONSTRAINT "runtime_app_schedules_placement_check"
        CHECK ("placement" IN ('docker', 'kubernetes', 'nomad')),
    CONSTRAINT "runtime_app_schedules_row_version_check"
        CHECK ("row_version" >= 1),
    CONSTRAINT "runtime_app_schedules_name_check"
        CHECK (char_length("name") BETWEEN 1 AND 128),
    CONSTRAINT "runtime_app_schedules_expression_check"
        CHECK (char_length("expression") BETWEEN 1 AND 256)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_schedules_workload_name_uidx"
    ON "runtime_app_schedules" ("organization_id", "service_id", "deployment_id", "name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_schedules_scope_enabled_idx"
    ON "runtime_app_schedules" ("organization_id", "service_id", "deployment_id", "enabled", "next_run_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_schedules_due_idx"
    ON "runtime_app_schedules" ("enabled", "next_run_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_schedule_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "schedule_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "environment" text,
    "trigger" text NOT NULL,
    "actor_type" text NOT NULL,
    "actor_id" text,
    "status" text DEFAULT 'enqueued' NOT NULL,
    "job_id" uuid,
    "scheduled_for" timestamp with time zone,
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "error" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_schedule_runs_trigger_check"
        CHECK ("trigger" IN ('manual', 'schedule')),
    CONSTRAINT "runtime_app_schedule_runs_actor_check"
        CHECK ("actor_type" IN ('workload', 'scheduler')),
    CONSTRAINT "runtime_app_schedule_runs_status_check"
        CHECK ("status" IN ('enqueued', 'succeeded', 'failed', 'skipped'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_app_schedule_runs_schedule_created_idx"
    ON "runtime_app_schedule_runs" ("schedule_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_schedule_runs_scope_created_idx"
    ON "runtime_app_schedule_runs" ("organization_id", "service_id", "deployment_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_schedule_runs_job_idx"
    ON "runtime_app_schedule_runs" ("job_id");
