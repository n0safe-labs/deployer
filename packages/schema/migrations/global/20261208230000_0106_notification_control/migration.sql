-- 0106_notification_control.sql
-- B6: per-person notification control, digest queuing and maintenance windows.
--
-- The channel table remains the delivery ledger's anchor. A person's preference
-- row is the routing source of truth; the dispatcher materializes one managed
-- `email` channel per opted-in user (`user-email:<userId>`) so cooldown,
-- one-open-incident and the delivery memo keep working unchanged. Digests are
-- queued here with a `(user_id, event_id)` unique key, which is what makes a
-- retried outbox envelope idempotent.
--
-- Maintenance windows are independent of release freezes: the same row can
-- silence alerts, block/queue deployments, or both. `node_id` is a Swarm node id
-- and deliberately carries no foreign key because the node inventory is local
-- SQLite while this table is platform-wide Postgres.

CREATE TABLE IF NOT EXISTS "notification_preferences" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "user_id" text NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "email_enabled" boolean DEFAULT true NOT NULL,
    "event_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "min_severity" text,
    "quiet_hours_enabled" boolean DEFAULT false NOT NULL,
    "quiet_hours_start" text DEFAULT '22:00' NOT NULL,
    "quiet_hours_end" text DEFAULT '07:00' NOT NULL,
    "quiet_hours_timezone" text DEFAULT 'UTC' NOT NULL,
    "quiet_hours_allow_critical" boolean DEFAULT true NOT NULL,
    "digest_cadence" text DEFAULT 'immediate' NOT NULL,
    "digest_hour" integer DEFAULT 9 NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "notification_preferences_user_id_unique" UNIQUE("user_id"),
    CONSTRAINT "notification_preferences_user_id_user_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "notification_preferences_enabled_idx"
    ON "notification_preferences" ("enabled");
--> statement-breakpoint

-- One personal channel per person. The prefix is reserved, so this partial index
-- cannot collide with an operator-created channel name.
CREATE UNIQUE INDEX IF NOT EXISTS "notification_channels_user_email_key"
    ON "notification_channels" ("name")
    WHERE "name" LIKE 'user-email:%';
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "notification_digest_queue" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "user_id" text NOT NULL,
    "channel_id" uuid NOT NULL,
    "event_id" uuid NOT NULL,
    "event_type" text NOT NULL,
    "severity" text NOT NULL,
    "title" text NOT NULL,
    "body" text NOT NULL,
    "resource_key" text NOT NULL,
    "project_id" uuid,
    "link" text,
    "occurred_at" timestamp with time zone NOT NULL,
    "due_at" timestamp with time zone NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "last_error" text,
    "delivered_at" timestamp with time zone,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "notification_digest_queue_user_id_user_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE cascade,
    CONSTRAINT "notification_digest_queue_channel_id_notification_channels_id_fk"
        FOREIGN KEY ("channel_id") REFERENCES "notification_channels"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "notification_digest_queue_user_event_key"
    ON "notification_digest_queue" ("user_id", "event_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "notification_digest_queue_due_idx"
    ON "notification_digest_queue" ("status", "due_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "notification_digest_queue_user_idx"
    ON "notification_digest_queue" ("user_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "maintenance_windows" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "name" text NOT NULL,
    "scope" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid,
    "node_id" text,
    "schedule_kind" text DEFAULT 'one_off' NOT NULL,
    "starts_at" timestamp with time zone,
    "ends_at" timestamp with time zone,
    "days" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "from_time" text DEFAULT '00:00' NOT NULL,
    "to_time" text DEFAULT '00:00' NOT NULL,
    "timezone" text DEFAULT 'UTC' NOT NULL,
    "suppress_notifications" boolean DEFAULT true NOT NULL,
    "deployment_action" text DEFAULT 'allow' NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "reason" text,
    "created_by" text,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "maintenance_windows_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade,
    CONSTRAINT "maintenance_windows_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "maintenance_windows_enabled_idx"
    ON "maintenance_windows" ("enabled");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "maintenance_windows_scope_idx"
    ON "maintenance_windows" ("scope", "project_id", "service_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "maintenance_windows_starts_idx"
    ON "maintenance_windows" ("starts_at");
--> statement-breakpoint

COMMENT ON TABLE "notification_preferences" IS
    'Per-person event subscriptions, quiet hours and digest cadence. The dispatcher materializes a managed personal email channel from this row.';
--> statement-breakpoint

COMMENT ON TABLE "notification_digest_queue" IS
    'Events held for a person''s digest. (user_id, event_id) is unique so a retried outbox envelope cannot queue twice.';
--> statement-breakpoint

COMMENT ON TABLE "maintenance_windows" IS
    'One-off or recurring local-time windows that silence alerts and/or block or queue deployments. The release policy and the dispatcher read the same row.';
