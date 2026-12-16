-- 0287_runtime_app_events.sql
-- G04: ordered runtime-app event stream plus a NOTIFY trigger so server-side
-- waiters can await new events without polling.

CREATE TABLE IF NOT EXISTS "runtime_app_events" (
    "sequence" bigserial PRIMARY KEY NOT NULL,
    "event_id" text NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text,
    "node_id" text,
    "type" text NOT NULL,
    "category" text NOT NULL,
    "source" text DEFAULT 'publish' NOT NULL,
    "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "published_at" timestamp with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_events_category_check"
        CHECK ("category" IN ('lifecycle', 'child', 'job', 'schedule', 'custom')),
    CONSTRAINT "runtime_app_events_source_check"
        CHECK ("source" IN ('publish', 'process', 'job', 'schedule', 'system')),
    CONSTRAINT "runtime_app_events_type_check"
        CHECK (char_length("type") BETWEEN 1 AND 160),
    CONSTRAINT "runtime_app_events_event_id_check"
        CHECK (char_length("event_id") BETWEEN 1 AND 128)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_events_event_id_uidx"
    ON "runtime_app_events" ("event_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_events_scope_sequence_idx"
    ON "runtime_app_events" ("organization_id", "service_id", "deployment_id", "sequence");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_events_scope_published_idx"
    ON "runtime_app_events" ("organization_id", "service_id", "deployment_id", "published_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_events_category_sequence_idx"
    ON "runtime_app_events" ("category", "sequence");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_events_org_published_idx"
    ON "runtime_app_events" ("organization_id", "published_at");
--> statement-breakpoint

CREATE OR REPLACE FUNCTION deployer_notify_runtime_app_events_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_notify('deployer_runtime_app_events_changes', TG_TABLE_NAME);
    RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS runtime_app_events_change_notify ON "runtime_app_events";
--> statement-breakpoint
CREATE TRIGGER runtime_app_events_change_notify
    AFTER INSERT OR UPDATE OR DELETE ON "runtime_app_events"
    FOR EACH STATEMENT
    EXECUTE FUNCTION deployer_notify_runtime_app_events_change();
