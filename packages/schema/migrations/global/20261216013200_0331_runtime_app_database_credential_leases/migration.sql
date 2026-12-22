-- 0331_runtime_app_database_credential_leases.sql
-- H03: short-lived app database credential leases, non-Docker managed database
-- runtime resource mappings and operation idempotency/audit ledger. Idempotent
-- for restored volumes. Credentials are only stored in the encryptedText
-- codec sealed credential_ciphertext column.

CREATE TABLE IF NOT EXISTS "runtime_app_database_credential_leases" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "environment_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "managed_database_id" uuid NOT NULL REFERENCES "managed_databases"("id") ON DELETE CASCADE,
    "database_name" text NOT NULL,
    "engine" text NOT NULL,
    "username" text NOT NULL,
    "role" text,
    "secret_ref" text NOT NULL,
    "generation" integer DEFAULT 1 NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "overlap_expires_at" timestamp with time zone,
    "redeemed_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "credential_ciphertext" text NOT NULL,
    "idempotency_key" text,
    "request_hash" text,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_database_credential_leases_engine_check"
        CHECK ("engine" IN ('postgres', 'mysql', 'mariadb', 'mongodb', 'redis')),
    CONSTRAINT "runtime_app_database_credential_leases_status_check"
        CHECK ("status" IN ('active', 'overlap', 'used', 'expired', 'revoked', 'failed')),
    CONSTRAINT "runtime_app_database_credential_leases_generation_check"
        CHECK ("generation" >= 1),
    CONSTRAINT "runtime_app_database_credential_leases_expiry_check"
        CHECK ("expires_at" > "issued_at"),
    CONSTRAINT "runtime_app_database_credential_leases_metadata_check"
        CHECK (jsonb_typeof("metadata") = 'object')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_database_credential_leases_scope_idx"
    ON "runtime_app_database_credential_leases" ("organization_id", "service_id", "deployment_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_database_credential_leases_managed_database_idx"
    ON "runtime_app_database_credential_leases" ("managed_database_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_database_credential_leases_status_expires_idx"
    ON "runtime_app_database_credential_leases" ("status", "expires_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_database_credential_leases_active_uidx"
    ON "runtime_app_database_credential_leases" ("organization_id", "service_id", "deployment_id", "managed_database_id")
    WHERE "status" = 'active';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_database_credential_leases_idempotency_uidx"
    ON "runtime_app_database_credential_leases" ("organization_id", "service_id", "deployment_id", "workload_id", "idempotency_key")
    WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "managed_database_runtime_resources" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "managed_database_id" uuid NOT NULL REFERENCES "managed_databases"("id") ON DELETE CASCADE,
    "provider" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "cluster_id" text,
    "namespace" text,
    "external_name" text NOT NULL,
    "external_uid" text,
    "external_generation" integer,
    "external_volume_name" text,
    "spec_hash" text,
    "revision" integer DEFAULT 1 NOT NULL,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "error" text,
    "last_operation_id" uuid,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "managed_database_runtime_resources_provider_check"
        CHECK ("provider" IN ('kubernetes', 'nomad')),
    CONSTRAINT "managed_database_runtime_resources_status_check"
        CHECK ("status" IN ('pending', 'provisioning', 'active', 'failed', 'deleted', 'refused', 'unknown')),
    CONSTRAINT "managed_database_runtime_resources_revision_check"
        CHECK ("revision" >= 1),
    CONSTRAINT "managed_database_runtime_resources_metadata_check"
        CHECK (jsonb_typeof("metadata") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "managed_database_runtime_resources_db_provider_uidx"
    ON "managed_database_runtime_resources" ("managed_database_id", "provider");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "managed_database_runtime_operations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "managed_database_id" uuid NOT NULL REFERENCES "managed_databases"("id") ON DELETE CASCADE,
    "provider" text NOT NULL,
    "operation" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "idempotency_key" text NOT NULL,
    "request_hash" text NOT NULL,
    "external_name" text,
    "external_uid" text,
    "refusal_code" text,
    "dependency" text,
    "manual_path" text,
    "error" text,
    "result" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "managed_database_runtime_operations_provider_check"
        CHECK ("provider" IN ('kubernetes', 'nomad')),
    CONSTRAINT "managed_database_runtime_operations_operation_check"
        CHECK ("operation" IN ('provision', 'update', 'delete', 'reconcile', 'status')),
    CONSTRAINT "managed_database_runtime_operations_status_check"
        CHECK ("status" IN ('pending', 'running', 'succeeded', 'failed', 'refused')),
    CONSTRAINT "managed_database_runtime_operations_result_check"
        CHECK (jsonb_typeof("result") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "managed_database_runtime_operations_idempotency_uidx"
    ON "managed_database_runtime_operations" ("organization_id", "managed_database_id", "provider", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "managed_database_runtime_operations_db_started_idx"
    ON "managed_database_runtime_operations" ("managed_database_id", "started_at");
