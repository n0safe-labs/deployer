-- 0341_runtime_app_watch_history.sql
-- H05 F5: durable runtime config/flags watch heads, retained event history and
-- opaque server-issued cursors. Scope/tenant identity comes from verified
-- workload claims; no secret material is stored here. Idempotent for restored
-- volumes.

CREATE TABLE IF NOT EXISTS "runtime_app_watch_heads" (
    "scope_key" text PRIMARY KEY NOT NULL,
    "kind" text NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid,
    "deployment_id" text,
    "workload_id" text,
    "subject_key" text DEFAULT '' NOT NULL,
    "revision" text NOT NULL,
    "etag" text NOT NULL,
    "last_modified" timestamp with time zone NOT NULL,
    "sequence" bigint DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_watch_heads_kind_check"
        CHECK ("kind" IN ('config', 'flags')),
    CONSTRAINT "runtime_app_watch_heads_sequence_check"
        CHECK ("sequence" >= 0),
    CONSTRAINT "runtime_app_watch_heads_scope_key_check"
        CHECK (char_length("scope_key") BETWEEN 1 AND 1024)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_watch_heads_org_kind_idx"
    ON "runtime_app_watch_heads" ("organization_id", "kind", "scope_key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "runtime_app_watch_events" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "scope_key" text NOT NULL REFERENCES "runtime_app_watch_heads"("scope_key") ON DELETE CASCADE,
    "kind" text NOT NULL,
    "organization_id" text NOT NULL,
    "sequence" bigint NOT NULL,
    "revision" text NOT NULL,
    "etag" text NOT NULL,
    "changed_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "event" jsonb NOT NULL,
    "last_modified" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_watch_events_kind_check"
        CHECK ("kind" IN ('config', 'flags')),
    CONSTRAINT "runtime_app_watch_events_sequence_check"
        CHECK ("sequence" > 0),
    CONSTRAINT "runtime_app_watch_events_changed_keys_check"
        CHECK (jsonb_typeof("changed_keys") = 'array'),
    CONSTRAINT "runtime_app_watch_events_event_check"
        CHECK (jsonb_typeof("event") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_watch_events_scope_sequence_uidx"
    ON "runtime_app_watch_events" ("scope_key", "sequence");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_watch_events_scope_sequence_idx"
    ON "runtime_app_watch_events" ("scope_key", "sequence");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_watch_events_created_idx"
    ON "runtime_app_watch_events" ("created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "runtime_app_watch_cursors" (
    "id" text PRIMARY KEY NOT NULL,
    "kind" text NOT NULL,
    "scope_key" text NOT NULL,
    "organization_id" text NOT NULL,
    "last_sequence" bigint NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    CONSTRAINT "runtime_app_watch_cursors_kind_check"
        CHECK ("kind" IN ('config', 'flags')),
    CONSTRAINT "runtime_app_watch_cursors_id_check"
        CHECK (char_length("id") BETWEEN 8 AND 512 AND left("id", 5) = 'wcur_'),
    CONSTRAINT "runtime_app_watch_cursors_last_sequence_check"
        CHECK ("last_sequence" >= 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_watch_cursors_scope_idx"
    ON "runtime_app_watch_cursors" ("scope_key", "kind", "last_sequence");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_watch_cursors_expires_idx"
    ON "runtime_app_watch_cursors" ("expires_at");
--> statement-breakpoint
