-- 0305_audit_correlation_enrichment.sql
-- G08: both audit trails carry request correlation fields (correlation id,
-- request id, W3C traceparent) outside the hashed canonical event fields.
-- Columns are nullable for historical rows; partial indexes keep only rows
-- that actually carry each correlation value.

ALTER TABLE "platform_audit_events"
    ADD COLUMN IF NOT EXISTS "correlation_id" text;
--> statement-breakpoint

ALTER TABLE "platform_audit_events"
    ADD COLUMN IF NOT EXISTS "request_id" text;
--> statement-breakpoint

ALTER TABLE "platform_audit_events"
    ADD COLUMN IF NOT EXISTS "traceparent" text;
--> statement-breakpoint

ALTER TABLE "auth_audit_events"
    ADD COLUMN IF NOT EXISTS "correlation_id" text;
--> statement-breakpoint

ALTER TABLE "auth_audit_events"
    ADD COLUMN IF NOT EXISTS "request_id" text;
--> statement-breakpoint

ALTER TABLE "auth_audit_events"
    ADD COLUMN IF NOT EXISTS "traceparent" text;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "platform_audit_events_correlation_id_idx"
    ON "platform_audit_events" ("correlation_id")
    WHERE "correlation_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "platform_audit_events_request_id_idx"
    ON "platform_audit_events" ("request_id")
    WHERE "request_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "platform_audit_events_traceparent_idx"
    ON "platform_audit_events" ("traceparent")
    WHERE "traceparent" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "auth_audit_events_correlation_id_idx"
    ON "auth_audit_events" ("correlation_id")
    WHERE "correlation_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "auth_audit_events_request_id_idx"
    ON "auth_audit_events" ("request_id")
    WHERE "request_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "auth_audit_events_traceparent_idx"
    ON "auth_audit_events" ("traceparent")
    WHERE "traceparent" IS NOT NULL;
