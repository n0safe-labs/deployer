-- 0335_runtime_app_webhooks.sql
-- H04 F3: public inbound webhook endpoints/delivery ledger and outbound event
-- webhook subscriptions/delivery ledger. Signing secrets are stored only in
-- `secret_sealed` text columns sealed by the encryptedText codec (no plaintext
-- defaults); inbound public tokens are stored only as SHA-256 hashes.
-- Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "runtime_app_webhook_endpoints" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "name" text NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "token_hash" text NOT NULL,
    "secret_sealed" text NOT NULL,
    "secret_rotated_at" timestamp with time zone,
    "event_filters" jsonb DEFAULT '["*"]'::jsonb NOT NULL,
    "max_body_bytes" integer DEFAULT 65536 NOT NULL,
    "rate_limit_per_minute" integer DEFAULT 60 NOT NULL,
    "forward_timeout_ms" integer DEFAULT 10000 NOT NULL,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_webhook_endpoints_name_check"
        CHECK (char_length("name") BETWEEN 1 AND 128),
    CONSTRAINT "runtime_app_webhook_endpoints_event_filters_check"
        CHECK (jsonb_typeof("event_filters") = 'array' AND jsonb_array_length("event_filters") <= 50),
    CONSTRAINT "runtime_app_webhook_endpoints_max_body_bytes_check"
        CHECK ("max_body_bytes" BETWEEN 256 AND 1048576),
    CONSTRAINT "runtime_app_webhook_endpoints_rate_limit_per_minute_check"
        CHECK ("rate_limit_per_minute" BETWEEN 1 AND 10000),
    CONSTRAINT "runtime_app_webhook_endpoints_forward_timeout_ms_check"
        CHECK ("forward_timeout_ms" BETWEEN 100 AND 60000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_webhook_endpoints_token_hash_uidx"
    ON "runtime_app_webhook_endpoints" ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_webhook_endpoints_scope_enabled_idx"
    ON "runtime_app_webhook_endpoints" ("organization_id", "service_id", "deployment_id", "workload_id", "enabled");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_webhook_inbound_deliveries" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "endpoint_id" uuid NOT NULL REFERENCES "runtime_app_webhook_endpoints"("id") ON DELETE CASCADE,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "event_type" text,
    "idempotency_key" text,
    "body_sha256" text NOT NULL,
    "body_size_bytes" integer NOT NULL,
    "signature_verified" boolean DEFAULT false NOT NULL,
    "status" text DEFAULT 'received' NOT NULL,
    "http_status" integer,
    "forward_status_code" integer,
    "attempts" integer DEFAULT 1 NOT NULL,
    "duration_ms" integer,
    "last_error" text,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "received_at" timestamp with time zone DEFAULT now() NOT NULL,
    "completed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_webhook_inbound_deliveries_status_check"
        CHECK ("status" IN ('received', 'forwarded', 'failed', 'refused', 'rejected', 'rate_limited', 'ignored')),
    CONSTRAINT "runtime_app_webhook_inbound_deliveries_body_size_bytes_check"
        CHECK ("body_size_bytes" >= 0),
    CONSTRAINT "runtime_app_webhook_inbound_deliveries_http_status_check"
        CHECK ("http_status" IS NULL OR "http_status" BETWEEN 100 AND 599),
    CONSTRAINT "runtime_app_webhook_inbound_deliveries_forward_status_code_check"
        CHECK ("forward_status_code" IS NULL OR "forward_status_code" BETWEEN 100 AND 599),
    CONSTRAINT "runtime_app_webhook_inbound_deliveries_attempts_check"
        CHECK ("attempts" >= 1),
    CONSTRAINT "runtime_app_webhook_inbound_deliveries_duration_ms_check"
        CHECK ("duration_ms" IS NULL OR "duration_ms" >= 0),
    CONSTRAINT "runtime_app_webhook_inbound_deliveries_metadata_check"
        CHECK (jsonb_typeof("metadata") = 'object'),
    CONSTRAINT "runtime_app_webhook_inbound_deliveries_refusal_check"
        CHECK ("status" <> 'refused' OR "refusal_code" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_webhook_inbound_deliveries_endpoint_idempotency_uidx"
    ON "runtime_app_webhook_inbound_deliveries" ("endpoint_id", "idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_webhook_inbound_deliveries_endpoint_received_idx"
    ON "runtime_app_webhook_inbound_deliveries" ("endpoint_id", "received_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_webhook_inbound_deliveries_scope_status_idx"
    ON "runtime_app_webhook_inbound_deliveries" ("organization_id", "service_id", "deployment_id", "workload_id", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_webhook_subscriptions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "name" text NOT NULL,
    "url" text NOT NULL,
    "secret_sealed" text NOT NULL,
    "secret_rotated_at" timestamp with time zone,
    "event_filters" jsonb DEFAULT '["*"]'::jsonb NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "timeout_ms" integer DEFAULT 10000 NOT NULL,
    "max_attempts" integer DEFAULT 5 NOT NULL,
    "backoff_base_ms" integer DEFAULT 1000 NOT NULL,
    "backoff_max_ms" integer DEFAULT 60000 NOT NULL,
    "last_event_sequence" bigint DEFAULT 0 NOT NULL,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_webhook_subscriptions_name_check"
        CHECK (char_length("name") BETWEEN 1 AND 128),
    CONSTRAINT "runtime_app_webhook_subscriptions_url_check"
        CHECK (char_length("url") BETWEEN 1 AND 2048 AND "url" ~ '^https?://[^[:space:]]+$'),
    CONSTRAINT "runtime_app_webhook_subscriptions_event_filters_check"
        CHECK (jsonb_typeof("event_filters") = 'array' AND jsonb_array_length("event_filters") <= 50),
    CONSTRAINT "runtime_app_webhook_subscriptions_timeout_ms_check"
        CHECK ("timeout_ms" BETWEEN 100 AND 60000),
    CONSTRAINT "runtime_app_webhook_subscriptions_max_attempts_check"
        CHECK ("max_attempts" BETWEEN 1 AND 20),
    CONSTRAINT "runtime_app_webhook_subscriptions_backoff_base_ms_check"
        CHECK ("backoff_base_ms" BETWEEN 100 AND 60000),
    CONSTRAINT "runtime_app_webhook_subscriptions_backoff_max_ms_check"
        CHECK ("backoff_max_ms" BETWEEN 100 AND 3600000),
    CONSTRAINT "runtime_app_webhook_subscriptions_backoff_order_check"
        CHECK ("backoff_max_ms" >= "backoff_base_ms"),
    CONSTRAINT "runtime_app_webhook_subscriptions_last_event_sequence_check"
        CHECK ("last_event_sequence" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_webhook_subscriptions_scope_name_uidx"
    ON "runtime_app_webhook_subscriptions" ("organization_id", "service_id", "deployment_id", "workload_id", "name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_webhook_subscriptions_scope_enabled_idx"
    ON "runtime_app_webhook_subscriptions" ("organization_id", "service_id", "deployment_id", "workload_id", "enabled");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_webhook_deliveries" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "subscription_id" uuid NOT NULL REFERENCES "runtime_app_webhook_subscriptions"("id") ON DELETE CASCADE,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "event_id" text NOT NULL,
    "event_type" text NOT NULL,
    "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "max_attempts" integer NOT NULL,
    "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamp with time zone,
    "last_status_code" integer,
    "last_error" text,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "delivered_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_webhook_deliveries_status_check"
        CHECK ("status" IN ('pending', 'delivering', 'retrying', 'delivered', 'failed', 'dead_letter', 'refused')),
    CONSTRAINT "runtime_app_webhook_deliveries_event_id_check"
        CHECK (char_length("event_id") BETWEEN 1 AND 200),
    CONSTRAINT "runtime_app_webhook_deliveries_event_type_check"
        CHECK (char_length("event_type") BETWEEN 1 AND 200),
    CONSTRAINT "runtime_app_webhook_deliveries_payload_check"
        CHECK (jsonb_typeof("payload") = 'object'),
    CONSTRAINT "runtime_app_webhook_deliveries_attempts_check"
        CHECK ("attempts" >= 0),
    CONSTRAINT "runtime_app_webhook_deliveries_max_attempts_check"
        CHECK ("max_attempts" >= 1),
    CONSTRAINT "runtime_app_webhook_deliveries_attempts_limit_check"
        CHECK ("attempts" <= "max_attempts"),
    CONSTRAINT "runtime_app_webhook_deliveries_last_status_code_check"
        CHECK ("last_status_code" IS NULL OR "last_status_code" BETWEEN 100 AND 599),
    CONSTRAINT "runtime_app_webhook_deliveries_refusal_check"
        CHECK ("status" <> 'refused' OR "refusal_code" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_webhook_deliveries_subscription_event_uidx"
    ON "runtime_app_webhook_deliveries" ("subscription_id", "event_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_webhook_deliveries_status_due_idx"
    ON "runtime_app_webhook_deliveries" ("status", "next_attempt_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_webhook_deliveries_lease_expires_idx"
    ON "runtime_app_webhook_deliveries" ("lease_expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_webhook_deliveries_scope_created_idx"
    ON "runtime_app_webhook_deliveries" ("organization_id", "service_id", "deployment_id", "workload_id", "created_at");
