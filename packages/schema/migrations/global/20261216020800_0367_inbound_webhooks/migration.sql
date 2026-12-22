-- 0367_inbound_webhooks.sql
-- H10 F5: generic inbound webhook endpoints + redacted event ledger, and the
-- runbook 'webhook' trigger kind.
--
-- Secrets (`secret`, `previous_secret`) are text columns written through the
-- `encryptedText` codec envelope, so a backup or shell SELECT sees ciphertext.
-- The event ledger stores only redacted/bounded payload JSON and settles
-- asynchronously via lease/attempt columns. Statements are idempotent for
-- restored volumes.

CREATE TABLE IF NOT EXISTS "inbound_webhook_endpoints" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "name" text NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "auth_mode" text DEFAULT 'hmac_sha256' NOT NULL,
    "secret" text NOT NULL,
    "previous_secret" text,
    "previous_secret_expires_at" timestamptz,
    "secret_rotated_at" timestamptz,
    "event_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "max_payload_bytes" integer DEFAULT 65536 NOT NULL,
    "rate_limit_per_minute" integer DEFAULT 60 NOT NULL,
    "runbook_id" uuid,
    "runbook_trigger_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text,
    "updated_by" text,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "inbound_webhook_endpoints_auth_mode_check"
        CHECK ("auth_mode" IN ('hmac_sha256', 'bearer')),
    CONSTRAINT "inbound_webhook_endpoints_name_check"
        CHECK (char_length("name") >= 1 AND char_length("name") <= 120),
    CONSTRAINT "inbound_webhook_endpoints_max_payload_bytes_check"
        CHECK ("max_payload_bytes" >= 256 AND "max_payload_bytes" <= 1048576),
    CONSTRAINT "inbound_webhook_endpoints_rate_limit_per_minute_check"
        CHECK ("rate_limit_per_minute" >= 1 AND "rate_limit_per_minute" <= 10000),
    CONSTRAINT "inbound_webhook_endpoints_event_types_check"
        CHECK (jsonb_typeof("event_types") = 'array' AND jsonb_array_length("event_types") <= 50),
    CONSTRAINT "inbound_webhook_endpoints_runbook_trigger_config_check"
        CHECK (jsonb_typeof("runbook_trigger_config") = 'object'),
    CONSTRAINT "inbound_webhook_endpoints_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inbound_webhook_endpoints_org_idx"
    ON "inbound_webhook_endpoints" ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inbound_webhook_endpoints_org_enabled_idx"
    ON "inbound_webhook_endpoints" ("organization_id", "enabled");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inbound_webhook_endpoints_runbook_idx"
    ON "inbound_webhook_endpoints" ("runbook_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inbound_webhook_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "endpoint_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "event_type" text NOT NULL,
    "idempotency_key" text,
    "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "payload_bytes" integer NOT NULL,
    "status" text DEFAULT 'received' NOT NULL,
    "matched_runbook_id" uuid,
    "runbook_run_id" text,
    "error" text,
    "source_ip" text,
    "attempts" integer DEFAULT 0 NOT NULL,
    "next_attempt_at" timestamptz,
    "locked_until" timestamptz,
    "received_at" timestamptz DEFAULT now() NOT NULL,
    "processed_at" timestamptz,
    CONSTRAINT "inbound_webhook_events_status_check"
        CHECK ("status" IN ('received', 'verified', 'duplicate', 'rejected', 'unmatched', 'triggered', 'trigger_failed', 'rate_limited')),
    CONSTRAINT "inbound_webhook_events_event_type_check"
        CHECK (char_length("event_type") >= 1 AND char_length("event_type") <= 200),
    CONSTRAINT "inbound_webhook_events_idempotency_key_check"
        CHECK ("idempotency_key" IS NULL OR char_length("idempotency_key") <= 200),
    CONSTRAINT "inbound_webhook_events_payload_check"
        CHECK (jsonb_typeof("payload") = 'object'),
    CONSTRAINT "inbound_webhook_events_payload_bytes_check"
        CHECK ("payload_bytes" >= 0),
    CONSTRAINT "inbound_webhook_events_attempts_check"
        CHECK ("attempts" >= 0),
    CONSTRAINT "inbound_webhook_events_error_check"
        CHECK ("error" IS NULL OR char_length("error") <= 4000),
    CONSTRAINT "inbound_webhook_events_endpoint_id_inbound_webhook_endpoints_id_fk"
        FOREIGN KEY ("endpoint_id") REFERENCES "inbound_webhook_endpoints"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inbound_webhook_events_endpoint_idempotency_uq"
    ON "inbound_webhook_events" ("endpoint_id", "idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inbound_webhook_events_endpoint_received_idx"
    ON "inbound_webhook_events" ("endpoint_id", "received_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inbound_webhook_events_org_received_idx"
    ON "inbound_webhook_events" ("organization_id", "received_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inbound_webhook_events_status_due_idx"
    ON "inbound_webhook_events" ("status", "next_attempt_at");
--> statement-breakpoint
ALTER TABLE "runbooks"
    DROP CONSTRAINT IF EXISTS "runbooks_trigger_kind_check";
--> statement-breakpoint
ALTER TABLE "runbooks"
    ADD CONSTRAINT "runbooks_trigger_kind_check"
    CHECK ("trigger_kind" IN ('manual', 'alert', 'incident', 'schedule', 'webhook'));
--> statement-breakpoint
ALTER TABLE "runbook_runs"
    DROP CONSTRAINT IF EXISTS "runbook_runs_trigger_check";
--> statement-breakpoint
ALTER TABLE "runbook_runs"
    ADD CONSTRAINT "runbook_runs_trigger_check"
    CHECK ("trigger" IN ('manual', 'alert', 'incident', 'schedule', 'webhook'));
--> statement-breakpoint
