-- 0304_auth_audit_filter_indexes.sql
-- G08: auth audit filter reads by result (defaulting a missing detail.result to
-- 'success') and by action, newest first. No columns change; the indexes are
-- the whole migration.

CREATE INDEX IF NOT EXISTS "auth_audit_events_result_created_idx"
    ON "auth_audit_events" (
        (COALESCE("detail" ->> 'result', 'success')),
        "created_at" DESC
    );
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "auth_audit_events_action_created_idx"
    ON "auth_audit_events" ("action", "created_at" DESC);
