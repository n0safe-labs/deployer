-- 0363_audit_siem_sinks.sql
-- H10 feature 1: audit SIEM sink configuration, per-sink/source delivery
-- checkpoints with worker leases, and the append-only delivery attempt ledger.
--
-- Idempotent on purpose: every object is created conditionally so a restored
-- volume that kept the DDL but lost the migration journal can re-run safely.
--
-- ── SECRETS ───────────────────────────────────────────────────────────────────
-- "credential_sealed" is written and read through the schema encryptedText
-- codec. Read projections never select it; they expose "has_credential" only.
-- Endpoint validation refuses userinfo, query strings and fragments so a token
-- cannot ride in a URL into the ledger, errors or audit rows.
--
-- ── SCOPE ─────────────────────────────────────────────────────────────────────
-- organization_id NULL is a platform-scoped sink (superAdmin mutation only).
-- A non-null organization_id limits delivery to events provably attributed to
-- that tenant (project/service ownership for platform_audit; explicit
-- detail.organizationId for auth_audit).
--
-- ── CLEANUP ───────────────────────────────────────────────────────────────────
-- Checkpoints and the delivery ledger cascade with their sink on delete. The
-- platform audit trail keeps the delete record separately with a bounded
-- metadata summary (no endpoint credential or query string).

CREATE TABLE IF NOT EXISTS "audit_siem_sinks" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text,
    "name" text NOT NULL,
    "kind" text NOT NULL,
    "endpoint" text NOT NULL,
    "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "sources" jsonb DEFAULT '["platform_audit"]'::jsonb NOT NULL,
    "action_prefixes" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "resource_type_prefixes" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "credential_sealed" text,
    "enabled" boolean DEFAULT true NOT NULL,
    "retry_max_attempts" integer DEFAULT 5 NOT NULL,
    "retry_backoff_base_ms" integer DEFAULT 1000 NOT NULL,
    "retry_backoff_max_ms" integer DEFAULT 60000 NOT NULL,
    "retry_timeout_ms" integer DEFAULT 10000 NOT NULL,
    "batch_size" integer DEFAULT 100 NOT NULL,
    "last_test_at" timestamp with time zone,
    "last_test_status" text,
    "last_test_error" text,
    "created_by" text,
    "updated_by" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "audit_siem_sinks_name_check"
        CHECK (length(btrim("name")) BETWEEN 1 AND 200),
    CONSTRAINT "audit_siem_sinks_kind_check"
        CHECK ("kind" IN ('webhook', 'splunk_hec', 'syslog_tcp')),
    CONSTRAINT "audit_siem_sinks_endpoint_check"
        CHECK (length(btrim("endpoint")) BETWEEN 1 AND 2048),
    CONSTRAINT "audit_siem_sinks_config_check"
        CHECK (jsonb_typeof("config") = 'object' AND octet_length("config"::text) <= 4096),
    CONSTRAINT "audit_siem_sinks_sources_check"
        CHECK (jsonb_typeof("sources") = 'array' AND jsonb_array_length("sources") BETWEEN 1 AND 2),
    CONSTRAINT "audit_siem_sinks_action_prefixes_check"
        CHECK (jsonb_typeof("action_prefixes") = 'array' AND jsonb_array_length("action_prefixes") <= 32),
    CONSTRAINT "audit_siem_sinks_resource_prefixes_check"
        CHECK (jsonb_typeof("resource_type_prefixes") = 'array' AND jsonb_array_length("resource_type_prefixes") <= 32),
    CONSTRAINT "audit_siem_sinks_retry_check"
        CHECK (
            "retry_max_attempts" BETWEEN 1 AND 20
            AND "retry_backoff_base_ms" BETWEEN 100 AND 600000
            AND "retry_backoff_max_ms" BETWEEN 100 AND 3600000
            AND "retry_backoff_max_ms" >= "retry_backoff_base_ms"
            AND "retry_timeout_ms" BETWEEN 1000 AND 30000
        ),
    CONSTRAINT "audit_siem_sinks_batch_size_check"
        CHECK ("batch_size" BETWEEN 1 AND 500),
    CONSTRAINT "audit_siem_sinks_test_status_check"
        CHECK ("last_test_status" IS NULL OR "last_test_status" IN ('ok', 'failed')),
    CONSTRAINT "audit_siem_sinks_test_coherence_check"
        CHECK (
            ("last_test_status" IS NULL AND "last_test_at" IS NULL AND "last_test_error" IS NULL)
            OR ("last_test_status" = 'ok' AND "last_test_at" IS NOT NULL AND "last_test_error" IS NULL)
            OR ("last_test_status" = 'failed' AND "last_test_at" IS NOT NULL AND "last_test_error" IS NOT NULL)
        ),
    CONSTRAINT "audit_siem_sinks_last_test_error_check"
        CHECK ("last_test_error" IS NULL OR char_length("last_test_error") <= 1024),
    CONSTRAINT "audit_siem_sinks_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "audit_siem_sinks_scope_name_uidx"
    ON "audit_siem_sinks" (COALESCE("organization_id", ''), "name");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "audit_siem_sinks_org_enabled_idx"
    ON "audit_siem_sinks" ("organization_id", "enabled");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_siem_checkpoints" (
    "sink_id" uuid NOT NULL,
    "source" text NOT NULL,
    "last_delivered_id" bigint DEFAULT 0 NOT NULL,
    "last_delivered_at" timestamp with time zone,
    "lease_owner" text,
    "lease_expires_at" timestamp with time zone,
    "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
    "consecutive_failures" integer DEFAULT 0 NOT NULL,
    "last_attempt_at" timestamp with time zone,
    "last_attempt_status" text,
    "last_http_status" integer,
    "last_error" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "audit_siem_checkpoints_pkey" PRIMARY KEY ("sink_id", "source"),
    CONSTRAINT "audit_siem_checkpoints_sink_id_audit_siem_sinks_id_fk"
        FOREIGN KEY ("sink_id") REFERENCES "audit_siem_sinks"("id") ON DELETE cascade,
    CONSTRAINT "audit_siem_checkpoints_source_check"
        CHECK ("source" IN ('platform_audit', 'auth_audit')),
    CONSTRAINT "audit_siem_checkpoints_cursor_check"
        CHECK ("last_delivered_id" >= 0),
    CONSTRAINT "audit_siem_checkpoints_failures_check"
        CHECK ("consecutive_failures" >= 0),
    CONSTRAINT "audit_siem_checkpoints_lease_check"
        CHECK (
            ("lease_owner" IS NULL AND "lease_expires_at" IS NULL)
            OR ("lease_owner" IS NOT NULL AND "lease_expires_at" IS NOT NULL)
        ),
    CONSTRAINT "audit_siem_checkpoints_attempt_status_check"
        CHECK ("last_attempt_status" IS NULL OR "last_attempt_status" IN ('delivered', 'failed')),
    CONSTRAINT "audit_siem_checkpoints_http_status_check"
        CHECK ("last_http_status" IS NULL OR "last_http_status" BETWEEN 100 AND 599),
    CONSTRAINT "audit_siem_checkpoints_last_error_check"
        CHECK ("last_error" IS NULL OR char_length("last_error") <= 1024)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "audit_siem_checkpoints_due_idx"
    ON "audit_siem_checkpoints" ("next_attempt_at", "sink_id", "source");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "audit_siem_deliveries" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "sink_id" uuid NOT NULL,
    "source" text NOT NULL,
    "batch_key" text NOT NULL,
    "first_event_id" bigint NOT NULL,
    "last_event_id" bigint NOT NULL,
    "event_count" integer NOT NULL,
    "attempt" integer NOT NULL,
    "status" text NOT NULL,
    "http_status" integer,
    "error" text,
    "started_at" timestamp with time zone NOT NULL,
    "finished_at" timestamp with time zone NOT NULL,
    "delivered_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "audit_siem_deliveries_sink_id_audit_siem_sinks_id_fk"
        FOREIGN KEY ("sink_id") REFERENCES "audit_siem_sinks"("id") ON DELETE cascade,
    CONSTRAINT "audit_siem_deliveries_source_check"
        CHECK ("source" IN ('platform_audit', 'auth_audit')),
    CONSTRAINT "audit_siem_deliveries_batch_key_check"
        CHECK (char_length("batch_key") BETWEEN 1 AND 200),
    CONSTRAINT "audit_siem_deliveries_range_check"
        CHECK ("first_event_id" >= 0 AND "last_event_id" >= "first_event_id"),
    CONSTRAINT "audit_siem_deliveries_event_count_check"
        CHECK ("event_count" BETWEEN 1 AND 500),
    CONSTRAINT "audit_siem_deliveries_attempt_check"
        CHECK ("attempt" >= 1),
    CONSTRAINT "audit_siem_deliveries_status_check"
        CHECK ("status" IN ('delivered', 'failed')),
    CONSTRAINT "audit_siem_deliveries_http_status_check"
        CHECK ("http_status" IS NULL OR "http_status" BETWEEN 100 AND 599),
    CONSTRAINT "audit_siem_deliveries_status_coherence_check"
        CHECK (
            ("status" = 'delivered' AND "delivered_at" IS NOT NULL AND "error" IS NULL)
            OR ("status" = 'failed' AND "delivered_at" IS NULL AND "error" IS NOT NULL)
        ),
    CONSTRAINT "audit_siem_deliveries_error_check"
        CHECK ("error" IS NULL OR char_length("error") <= 1024)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "audit_siem_deliveries_batch_attempt_uidx"
    ON "audit_siem_deliveries" ("sink_id", "source", "batch_key", "attempt");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "audit_siem_deliveries_sink_started_idx"
    ON "audit_siem_deliveries" ("sink_id", "started_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "audit_siem_deliveries_sink_source_created_idx"
    ON "audit_siem_deliveries" ("sink_id", "source", "created_at" DESC);
