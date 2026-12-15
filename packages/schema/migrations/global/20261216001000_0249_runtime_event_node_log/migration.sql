-- 0249_runtime_event_node_log.sql
-- F04: fleet-wide node tag on persisted runtime activities and the single-row
-- event-log retention policy written by the BFF and read by the runtime.
-- See packages/schema/src/global/runtime/docker-runtime-activity.ts, which declares
-- the same column, index and table.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that kept the DDL
-- but lost the migration journal can re-run this safely.

ALTER TABLE "docker_runtime_activities" ADD COLUMN IF NOT EXISTS "node_id" text;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "docker_runtime_activities_node_occurred_idx"
    ON "docker_runtime_activities" ("node_id", "occurred_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "docker_event_log_policies" (
    "id" text PRIMARY KEY NOT NULL,
    "retention_days" integer DEFAULT 7 NOT NULL,
    "updated_by" text,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
