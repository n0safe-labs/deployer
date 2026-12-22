-- 0356_heartbeat_monitors.sql
-- H08: heartbeat/dead-man monitors, their ping history, transition timeline and
-- the singleton evaluator heartbeat/lease.
--
-- Every object is created conditionally and the evaluator singleton is seeded
-- idempotently so a restored volume that kept the DDL can re-run this migration
-- safely. Monitors are tenant-scoped rows (`organization_id`); pings and events
-- cascade with their monitor. The evaluator row has no tenant: one evaluator
-- scans every active monitor across organizations under a single lease.

CREATE TABLE IF NOT EXISTS "heartbeat_monitors" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "service_id" uuid,
    "name" text NOT NULL,
    "description" text,
    "expected_interval_seconds" integer NOT NULL,
    "grace_seconds" integer NOT NULL,
    "token_hash" text NOT NULL,
    "state" text DEFAULT 'unknown' NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "paused_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "last_ping_at" timestamp with time zone,
    "last_state_changed_at" timestamp with time zone,
    "created_by" text,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "heartbeat_monitors_name_check"
        CHECK (length(btrim("name")) > 0 AND char_length("name") <= 200),
    CONSTRAINT "heartbeat_monitors_description_check"
        CHECK ("description" IS NULL OR char_length("description") <= 4000),
    CONSTRAINT "heartbeat_monitors_interval_check"
        CHECK ("expected_interval_seconds" BETWEEN 1 AND 86400),
    CONSTRAINT "heartbeat_monitors_grace_check"
        CHECK ("grace_seconds" BETWEEN 0 AND 86400),
    CONSTRAINT "heartbeat_monitors_token_hash_check"
        CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "heartbeat_monitors_state_check"
        CHECK ("state" IN ('unknown', 'healthy', 'late', 'down')),
    CONSTRAINT "heartbeat_monitors_status_check"
        CHECK ("status" IN ('active', 'paused', 'revoked')),
    CONSTRAINT "heartbeat_monitors_status_coherence_check"
        CHECK (
            ("status" = 'active' AND "paused_at" IS NULL AND "revoked_at" IS NULL)
            OR ("status" = 'paused' AND "paused_at" IS NOT NULL AND "revoked_at" IS NULL)
            OR ("status" = 'revoked' AND "revoked_at" IS NOT NULL)
        ),
    CONSTRAINT "heartbeat_monitors_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade,
    CONSTRAINT "heartbeat_monitors_service_id_services_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "heartbeat_monitors_token_hash_uniq"
    ON "heartbeat_monitors" ("token_hash");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "heartbeat_monitors_org_name_uniq"
    ON "heartbeat_monitors" ("organization_id", "name");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "heartbeat_monitors_org_status_idx"
    ON "heartbeat_monitors" ("organization_id", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "heartbeat_pings" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "monitor_id" uuid NOT NULL,
    "received_at" timestamp with time zone NOT NULL,
    "source" text,
    "user_agent" text,
    CONSTRAINT "heartbeat_pings_source_check"
        CHECK ("source" IS NULL OR char_length("source") <= 200),
    CONSTRAINT "heartbeat_pings_user_agent_check"
        CHECK ("user_agent" IS NULL OR char_length("user_agent") <= 500),
    CONSTRAINT "heartbeat_pings_monitor_id_heartbeat_monitors_id_fk"
        FOREIGN KEY ("monitor_id") REFERENCES "heartbeat_monitors"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "heartbeat_pings_monitor_received_idx"
    ON "heartbeat_pings" ("monitor_id", "received_at" DESC);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "heartbeat_monitor_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "monitor_id" uuid NOT NULL,
    "kind" text NOT NULL,
    "previous_state" text,
    "next_state" text,
    "occurred_at" timestamp with time zone NOT NULL,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "dedupe_key" text,
    CONSTRAINT "heartbeat_monitor_events_kind_check"
        CHECK ("kind" IN ('ping', 'late', 'down', 'recovered', 'paused', 'resumed', 'created', 'updated', 'deleted', 'revoked')),
    CONSTRAINT "heartbeat_monitor_events_state_check"
        CHECK (
            ("previous_state" IS NULL OR "previous_state" IN ('unknown', 'healthy', 'late', 'down'))
            AND ("next_state" IS NULL OR "next_state" IN ('unknown', 'healthy', 'late', 'down'))
        ),
    CONSTRAINT "heartbeat_monitor_events_detail_check"
        CHECK (jsonb_typeof("detail") = 'object' AND octet_length("detail"::text) <= 4096),
    CONSTRAINT "heartbeat_monitor_events_dedupe_check"
        CHECK ("dedupe_key" IS NULL OR (char_length("dedupe_key") BETWEEN 1 AND 300)),
    CONSTRAINT "heartbeat_monitor_events_monitor_id_heartbeat_monitors_id_fk"
        FOREIGN KEY ("monitor_id") REFERENCES "heartbeat_monitors"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "heartbeat_monitor_events_dedupe_key_uniq"
    ON "heartbeat_monitor_events" ("dedupe_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "heartbeat_monitor_events_monitor_occurred_idx"
    ON "heartbeat_monitor_events" ("monitor_id", "occurred_at" DESC);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "heartbeat_evaluator_state" (
    "id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamp with time zone,
    "last_started_at" timestamp with time zone,
    "last_finished_at" timestamp with time zone,
    "last_success_at" timestamp with time zone,
    "last_error" text,
    "evaluated_monitors" integer DEFAULT 0 NOT NULL,
    "transitions" integer DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "heartbeat_evaluator_state_singleton_check"
        CHECK ("id" = 'default'),
    CONSTRAINT "heartbeat_evaluator_state_counts_check"
        CHECK ("evaluated_monitors" >= 0 AND "transitions" >= 0),
    CONSTRAINT "heartbeat_evaluator_state_lease_check"
        CHECK (
            ("lease_owner" IS NULL AND "lease_expires_at" IS NULL)
            OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL)
        ),
    CONSTRAINT "heartbeat_evaluator_state_last_error_check"
        CHECK ("last_error" IS NULL OR char_length("last_error") <= 2000)
);
--> statement-breakpoint

INSERT INTO "heartbeat_evaluator_state" ("id") VALUES ('default')
    ON CONFLICT ("id") DO NOTHING;
