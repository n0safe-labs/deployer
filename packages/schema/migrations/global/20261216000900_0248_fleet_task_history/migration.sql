-- 0248_fleet_task_history.sql
-- F04: fleet operations history — persisted swarm task state transitions and
-- operator-initiated service operations, both tagged with the node they occurred on.
-- See packages/schema/src/global/runtime/docker-runtime-activity.ts, which declares
-- the same tables, columns and indexes.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that kept the DDL
-- but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "docker_task_history" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "fingerprint" text NOT NULL,
    "task_id" text NOT NULL,
    "service_id" text,
    "service_name" text,
    "node_id" text,
    "slot" integer,
    "state" text NOT NULL,
    "desired_state" text,
    "previous_state" text,
    "event_kind" text DEFAULT 'observed' NOT NULL,
    "error" text,
    "image" text,
    "container_id" text,
    "occurred_at" timestamp with time zone NOT NULL,
    "observed_at" timestamp with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "docker_task_history_fingerprint_uidx"
    ON "docker_task_history" ("fingerprint");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "docker_task_history_occurred_idx"
    ON "docker_task_history" ("occurred_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "docker_task_history_node_occurred_idx"
    ON "docker_task_history" ("node_id", "occurred_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "docker_task_history_service_occurred_idx"
    ON "docker_task_history" ("service_id", "occurred_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "docker_task_history_task_occurred_idx"
    ON "docker_task_history" ("task_id", "occurred_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "docker_task_history_state_idx"
    ON "docker_task_history" ("state");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "docker_service_operations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "service_id" text NOT NULL,
    "service_name" text,
    "node_id" text,
    "action" text NOT NULL,
    "source" text NOT NULL,
    "actor_id" text,
    "actor_name" text,
    "reason" text,
    "detail" jsonb,
    "occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "docker_service_operations_occurred_idx"
    ON "docker_service_operations" ("occurred_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "docker_service_operations_service_occurred_idx"
    ON "docker_service_operations" ("service_id", "occurred_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "docker_service_operations_action_idx"
    ON "docker_service_operations" ("action");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "docker_service_operations_node_idx"
    ON "docker_service_operations" ("node_id");
