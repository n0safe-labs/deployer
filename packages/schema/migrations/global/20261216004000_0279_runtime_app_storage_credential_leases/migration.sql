-- 0279_runtime_app_storage_credential_leases.sql
-- G03: leases for workload-scoped storage credentials.
--
-- A lease records WHICH workload may use WHICH bucket and prefix, when it was
-- issued and when it expires. It stores only the access key id (needed to
-- revoke the credential later), NEVER the secret access key or session token.
-- A partial unique index allows at most one active lease per workload/bucket;
-- rotation moves the previous row to revoked/expired before inserting the new
-- active lease.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Table, constraints and indexes are created conditionally so a restored
-- volume that kept the DDL but lost the migration journal can re-run this
-- safely.

CREATE TABLE IF NOT EXISTS "runtime_app_storage_credential_leases" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "bucket_id" uuid NOT NULL,
    "bucket_name" text NOT NULL,
    "prefix" text,
    "access_key_id" text NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "revoked_at" timestamp with time zone,
    "last_error" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_storage_credential_leases_status_check"
        CHECK ("status" IN ('active', 'expired', 'revoked', 'failed')),
    CONSTRAINT "runtime_app_storage_credential_leases_bucket_name_check"
        CHECK (char_length("bucket_name") > 0)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_storage_credential_leases_active_uidx"
    ON "runtime_app_storage_credential_leases" ("organization_id", "service_id", "deployment_id", "bucket_id")
    WHERE "status" = 'active';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_storage_credential_leases_workload_bucket_idx"
    ON "runtime_app_storage_credential_leases" ("organization_id", "service_id", "deployment_id", "bucket_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_storage_credential_leases_status_expires_idx"
    ON "runtime_app_storage_credential_leases" ("status", "expires_at");
