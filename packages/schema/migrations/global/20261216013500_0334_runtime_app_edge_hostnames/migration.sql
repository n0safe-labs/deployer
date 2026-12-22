-- 0334_runtime_app_edge_hostnames.sql
-- H04 F2: per-workload hostname request/verification ledger and route
-- application state. Verification tokens are public DNS TXT challenge values;
-- no secret material is stored here. Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "runtime_app_hostnames" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "host" text NOT NULL,
    "path_prefix" text DEFAULT '/' NOT NULL,
    "scheme" text DEFAULT 'https' NOT NULL,
    "status" text DEFAULT 'pending_verification' NOT NULL,
    "verification_token" text NOT NULL,
    "verification_method" text DEFAULT 'txt_record' NOT NULL,
    "verification_record_name" text NOT NULL,
    "verified_at" timestamp with time zone,
    "last_checked_at" timestamp with time zone,
    "last_error" text,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "route_status" text DEFAULT 'unrouted' NOT NULL,
    "route_provider" text,
    "route_ref" text,
    "route_refusal_code" text,
    "route_dependency" text,
    "route_manual_path" text,
    "route_applied_at" timestamp with time zone,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_hostnames_status_check"
        CHECK ("status" IN ('pending_verification', 'verified', 'verified_unrouted', 'failed', 'refused', 'removed')),
    CONSTRAINT "runtime_app_hostnames_route_status_check"
        CHECK ("route_status" IN ('unrouted', 'routing_refused', 'routed', 'removed')),
    CONSTRAINT "runtime_app_hostnames_scheme_check"
        CHECK ("scheme" IN ('https', 'http')),
    CONSTRAINT "runtime_app_hostnames_host_check"
        CHECK (char_length("host") BETWEEN 1 AND 253 AND "host" = lower("host")),
    CONSTRAINT "runtime_app_hostnames_path_prefix_check"
        CHECK (char_length("path_prefix") >= 1 AND left("path_prefix", 1) = '/'),
    CONSTRAINT "runtime_app_hostnames_verification_method_check"
        CHECK ("verification_method" IN ('txt_record')),
    CONSTRAINT "runtime_app_hostnames_metadata_check"
        CHECK (jsonb_typeof("metadata") = 'object'),
    CONSTRAINT "runtime_app_hostnames_status_refusal_check"
        CHECK ("status" <> 'refused' OR "refusal_code" IS NOT NULL),
    CONSTRAINT "runtime_app_hostnames_route_status_refusal_check"
        CHECK ("route_status" <> 'routing_refused' OR "route_refusal_code" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_hostnames_active_uidx"
    ON "runtime_app_hostnames" ("organization_id", "service_id", "deployment_id", "workload_id", "host", "path_prefix")
    WHERE "status" <> 'removed';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_hostnames_scope_status_idx"
    ON "runtime_app_hostnames" ("organization_id", "service_id", "deployment_id", "workload_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_hostnames_host_idx"
    ON "runtime_app_hostnames" ("host");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_hostnames_pending_idx"
    ON "runtime_app_hostnames" ("status", "last_checked_at");
