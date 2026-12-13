-- Scheduled one-shot workloads (packages/nest/schema/src/global/runtime/schedule.ts).
-- A schedule is configuration; a run is the durable record of one attempt, written before
-- the container starts so a restart leaves a trace instead of a forgotten job.

CREATE TYPE "service_schedule_kind" AS ENUM ('cron', 'interval');
CREATE TYPE "service_schedule_overlap" AS ENUM ('skip', 'allow', 'replace');
CREATE TYPE "service_schedule_run_status" AS ENUM ('queued', 'running', 'success', 'failed', 'skipped');
CREATE TYPE "service_schedule_run_trigger" AS ENUM ('clock', 'manual', 'webhook');

CREATE TABLE IF NOT EXISTS "service_schedules" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "service_id" uuid NOT NULL REFERENCES "services"("id") ON DELETE CASCADE,
    "name" text NOT NULL,
    "enabled" boolean NOT NULL DEFAULT true,
    "schedule_kind" "service_schedule_kind" NOT NULL,
    -- 5-field cron, or a duration (30s, 15m, 6h, 1d) for interval schedules.
    "expression" text NOT NULL,
    -- IANA zone the cron fields are read in.
    "timezone" text NOT NULL DEFAULT 'UTC',
    "overlap" "service_schedule_overlap" NOT NULL DEFAULT 'skip',
    "command" text NOT NULL,
    "retries" integer NOT NULL DEFAULT 0,
    "timeout_seconds" integer NOT NULL DEFAULT 600,
    "ttl_seconds" integer NOT NULL DEFAULT 3600,
    "row_version" integer NOT NULL DEFAULT 0,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "service_schedules_service_name_uniq"
    ON "service_schedules" ("service_id", "name");
CREATE INDEX IF NOT EXISTS "service_schedules_service_idx"
    ON "service_schedules" ("service_id");
CREATE INDEX IF NOT EXISTS "service_schedules_enabled_idx"
    ON "service_schedules" ("enabled");

CREATE TABLE IF NOT EXISTS "service_schedule_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "schedule_id" uuid NOT NULL REFERENCES "service_schedules"("id") ON DELETE CASCADE,
    "status" "service_schedule_run_status" NOT NULL DEFAULT 'queued',
    "trigger" "service_schedule_run_trigger" NOT NULL,
    "started_at" timestamp,
    "finished_at" timestamp,
    "exit_code" integer,
    "container_id" text,
    "error" text,
    "created_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "service_schedule_runs_schedule_created_idx"
    ON "service_schedule_runs" ("schedule_id", "created_at");
CREATE INDEX IF NOT EXISTS "service_schedule_runs_status_idx"
    ON "service_schedule_runs" ("status");
