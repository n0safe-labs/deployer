-- 0221_maintenance_suppression.sql
-- The fault/suppression ledger for maintenance windows: one row per dispatch
-- decision (not per channel), written by the dispatcher at the maintenance
-- suppression point.
--
-- `suppressed = true`  — a suppressible fault/recovery during an active window.
-- `suppressed = false` — a hard failure (or unknown type) was delivered instead,
--                        because the suppression policy refuses to silence it.
--
-- `window_id` is ON DELETE SET NULL and `window_name` is a snapshot, so deleting
-- a window keeps the history that explains the silence. The scope ids are text
-- evidence (the ids the event carried), not foreign keys: a Swarm node id lives
-- outside Postgres.

CREATE TABLE IF NOT EXISTS "maintenance_window_suppressions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "window_id" uuid,
    "window_name" text NOT NULL,
    "event_id" text NOT NULL,
    "event_type" text NOT NULL,
    "category" text NOT NULL,
    "scope" text NOT NULL,
    "project_id" text,
    "service_id" text,
    "node_id" text,
    "reason" text NOT NULL,
    "suppressed" boolean NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "maintenance_window_suppressions_category_check"
        CHECK ("category" IN ('fault', 'recovery', 'hard', 'unknown')),
    CONSTRAINT "maintenance_window_suppressions_scope_check"
        CHECK ("scope" IN ('platform', 'project', 'service', 'node')),
    CONSTRAINT "maintenance_window_suppressions_window_id_maintenance_windows_id_fk"
        FOREIGN KEY ("window_id") REFERENCES "maintenance_windows"("id")
        ON DELETE set null
);
--> statement-breakpoint

-- Per-window counts for the last 7 days (the visibility read).
CREATE INDEX IF NOT EXISTS "maintenance_window_suppressions_window_idx"
    ON "maintenance_window_suppressions" ("window_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "maintenance_window_suppressions_created_idx"
    ON "maintenance_window_suppressions" ("created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "maintenance_window_suppressions_window_created_idx"
    ON "maintenance_window_suppressions" ("window_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "maintenance_window_suppressions_suppressed_created_idx"
    ON "maintenance_window_suppressions" ("suppressed", "created_at");
