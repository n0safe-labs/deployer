-- 0338_runtime_app_metrics.sql
-- H05 F2: app metric emit idempotency ledger, scrape-config self-service and
-- LISTEN/NOTIFY trigger on runtime-owned service_metric_samples.
-- auth_secret_ref stores a reference only, never a secret value. Idempotent
-- for restored volumes.

CREATE TABLE IF NOT EXISTS "runtime_app_metric_emit_requests" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text,
    "workload_id" text,
    "idempotency_key" text,
    "fingerprint" text NOT NULL,
    "request_hash" text NOT NULL,
    "response" jsonb,
    "point_count" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at" timestamp with time zone,
    CONSTRAINT "runtime_app_metric_emit_requests_point_count_check"
        CHECK ("point_count" BETWEEN 0 AND 500),
    CONSTRAINT "runtime_app_metric_emit_requests_request_hash_check"
        CHECK (char_length("request_hash") BETWEEN 1 AND 128),
    CONSTRAINT "runtime_app_metric_emit_requests_fingerprint_check"
        CHECK (char_length("fingerprint") BETWEEN 1 AND 128),
    CONSTRAINT "runtime_app_metric_emit_requests_response_check"
        CHECK ("response" IS NULL OR jsonb_typeof("response") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_metric_emit_requests_idempotency_uidx"
    ON "runtime_app_metric_emit_requests" ("organization_id", "service_id", "idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_metric_emit_requests_fingerprint_idx"
    ON "runtime_app_metric_emit_requests" ("organization_id", "service_id", "fingerprint");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_metric_emit_requests_scope_created_idx"
    ON "runtime_app_metric_emit_requests" ("organization_id", "service_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_scrape_configs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text,
    "enabled" boolean DEFAULT false NOT NULL,
    "path" text DEFAULT '/metrics' NOT NULL,
    "port" integer NOT NULL,
    "scheme" text DEFAULT 'http' NOT NULL,
    "interval_seconds" integer NOT NULL,
    "timeout_ms" integer NOT NULL,
    "labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "auth_secret_ref" text,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_scrape_configs_scheme_check"
        CHECK ("scheme" IN ('http', 'https')),
    CONSTRAINT "runtime_app_scrape_configs_path_check"
        CHECK (left("path", 1) = '/' AND char_length("path") BETWEEN 1 AND 512 AND position('..' in "path") = 0 AND position('?' in "path") = 0 AND position('#' in "path") = 0),
    CONSTRAINT "runtime_app_scrape_configs_port_check"
        CHECK ("port" BETWEEN 1 AND 65535),
    CONSTRAINT "runtime_app_scrape_configs_interval_seconds_check"
        CHECK ("interval_seconds" BETWEEN 1 AND 3600),
    CONSTRAINT "runtime_app_scrape_configs_timeout_ms_check"
        CHECK ("timeout_ms" BETWEEN 100 AND 60000),
    CONSTRAINT "runtime_app_scrape_configs_labels_check"
        CHECK (jsonb_typeof("labels") = 'object'),
    CONSTRAINT "runtime_app_scrape_configs_version_check"
        CHECK ("version" >= 1),
    CONSTRAINT "runtime_app_scrape_configs_auth_secret_ref_check"
        CHECK ("auth_secret_ref" IS NULL OR char_length("auth_secret_ref") BETWEEN 1 AND 512)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_scrape_configs_scope_uidx"
    ON "runtime_app_scrape_configs" ("organization_id", "service_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_scrape_configs_scope_updated_idx"
    ON "runtime_app_scrape_configs" ("organization_id", "service_id", "updated_at");
--> statement-breakpoint

-- App-emitted samples are stored in runtime-owned service_metric_samples
-- (source = 'service'). This trigger emits a hint on LISTEN channel
-- deployer_service_metric_samples_changes; streams re-query authoritative rows.
CREATE OR REPLACE FUNCTION "notify_service_metric_samples_changes"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM pg_notify('deployer_service_metric_samples_changes', '');
    RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "service_metric_samples_notify_change" ON "service_metric_samples";
--> statement-breakpoint
CREATE TRIGGER "service_metric_samples_notify_change"
    AFTER INSERT ON "service_metric_samples"
    FOR EACH STATEMENT
    EXECUTE FUNCTION "notify_service_metric_samples_changes"();
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_metric_samples_emit_scope_observed_idx"
    ON "service_metric_samples" ("organization_id", "service_id", "source", "observed_at", "id");
