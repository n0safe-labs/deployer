-- 0336_runtime_app_cdn_purges.sql
-- H04 F4: self-service CDN purge request/operation ledger with host results,
-- idempotency fingerprint and typed refusal fields. No secret material is
-- stored here. Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "runtime_app_cdn_purge_requests" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "kind" text NOT NULL,
    "targets" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "hosts" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "config_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "host_results" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "error" text,
    "idempotency_key" text,
    "request_fingerprint" text NOT NULL,
    "requested_by" text,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "completed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_cdn_purge_requests_kind_check"
        CHECK ("kind" IN ('all', 'urls', 'tags', 'prefix')),
    CONSTRAINT "runtime_app_cdn_purge_requests_status_check"
        CHECK ("status" IN ('pending', 'succeeded', 'partial', 'failed', 'refused')),
    CONSTRAINT "runtime_app_cdn_purge_requests_targets_check"
        CHECK (jsonb_typeof("targets") = 'array'),
    CONSTRAINT "runtime_app_cdn_purge_requests_hosts_check"
        CHECK (jsonb_typeof("hosts") = 'array'),
    CONSTRAINT "runtime_app_cdn_purge_requests_config_ids_check"
        CHECK (jsonb_typeof("config_ids") = 'array'),
    CONSTRAINT "runtime_app_cdn_purge_requests_host_results_check"
        CHECK (jsonb_typeof("host_results") = 'array'),
    CONSTRAINT "runtime_app_cdn_purge_requests_request_fingerprint_check"
        CHECK (char_length("request_fingerprint") BETWEEN 1 AND 256),
    CONSTRAINT "runtime_app_cdn_purge_requests_refusal_check"
        CHECK ("status" <> 'refused' OR "refusal_code" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_cdn_purge_requests_idempotency_uidx"
    ON "runtime_app_cdn_purge_requests" ("organization_id", "service_id", "deployment_id", "workload_id", "idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_cdn_purge_requests_scope_created_idx"
    ON "runtime_app_cdn_purge_requests" ("organization_id", "service_id", "deployment_id", "workload_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_cdn_purge_requests_status_created_idx"
    ON "runtime_app_cdn_purge_requests" ("status", "created_at");
