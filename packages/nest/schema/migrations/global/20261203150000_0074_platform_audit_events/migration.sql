-- Platform audit trail: append-only and hash-chained (packages/nest/schema/src/global/platform/platform-audit.ts).
--
-- One row per privileged mutation the edge performed. There is no updated_at and no writer path
-- that updates or deletes a row: hash = SHA-256(canonical event fields + prev_hash), and
-- prev_hash is the previous row's hash, so an edit breaks the chain at the next event.
--
-- No foreign keys on purpose: a deleted project or account must not rewrite the record of what
-- happened to it, so the ids are values captured at the time.
CREATE TABLE IF NOT EXISTS "platform_audit_events" (
    "id" bigserial PRIMARY KEY,
    "occurred_at" timestamp with time zone NOT NULL DEFAULT now(),
    "actor_user_id" text,
    "actor_label" text NOT NULL,
    "action" text NOT NULL,
    "resource_type" text NOT NULL,
    "resource_id" text,
    "project_id" text,
    "service_id" text,
    "summary" text NOT NULL,
    "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "ip" text,
    "user_agent" text,
    "prev_hash" text,
    "hash" text NOT NULL
);

CREATE INDEX IF NOT EXISTS "platform_audit_events_occurred_at_idx"
    ON "platform_audit_events" ("occurred_at");
CREATE INDEX IF NOT EXISTS "platform_audit_events_actor_idx"
    ON "platform_audit_events" ("actor_user_id");
CREATE INDEX IF NOT EXISTS "platform_audit_events_action_idx"
    ON "platform_audit_events" ("action");
CREATE INDEX IF NOT EXISTS "platform_audit_events_resource_idx"
    ON "platform_audit_events" ("resource_type", "resource_id");
CREATE INDEX IF NOT EXISTS "platform_audit_events_project_idx"
    ON "platform_audit_events" ("project_id");
CREATE INDEX IF NOT EXISTS "platform_audit_events_service_idx"
    ON "platform_audit_events" ("service_id");
CREATE UNIQUE INDEX IF NOT EXISTS "platform_audit_events_hash_uniq"
    ON "platform_audit_events" ("hash");
