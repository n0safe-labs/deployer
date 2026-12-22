-- 0329_runtime_app_secret_write_bindings.sql
-- H03: secret grant write/bind metadata, app-owned sealed secrets, workload
-- secret bindings and app-owned secret lease support. Idempotent for restored
-- volumes. Secret values are only stored in encryptedText codec sealed columns.

ALTER TABLE "runtime_app_secret_grants"
    ADD COLUMN IF NOT EXISTS "allow_write" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    ADD COLUMN IF NOT EXISTS "deployment_id" text;
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    ADD COLUMN IF NOT EXISTS "path_prefix" text;
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    ADD COLUMN IF NOT EXISTS "revoked_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    ADD COLUMN IF NOT EXISTS "rotation_interval_seconds" integer;
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    ADD COLUMN IF NOT EXISTS "revision" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    DROP CONSTRAINT IF EXISTS "runtime_app_secret_grants_path_prefix_check";
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    ADD CONSTRAINT "runtime_app_secret_grants_path_prefix_check"
    CHECK ("path_prefix" IS NULL OR char_length("path_prefix") <= 300);
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    DROP CONSTRAINT IF EXISTS "runtime_app_secret_grants_rotation_interval_seconds_check";
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    ADD CONSTRAINT "runtime_app_secret_grants_rotation_interval_seconds_check"
    CHECK ("rotation_interval_seconds" IS NULL OR "rotation_interval_seconds" > 0);
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    DROP CONSTRAINT IF EXISTS "runtime_app_secret_grants_revision_check";
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_grants"
    ADD CONSTRAINT "runtime_app_secret_grants_revision_check"
    CHECK ("revision" >= 1);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_secret_grants_org_ref_expires_idx"
    ON "runtime_app_secret_grants" ("organization_id", "secret_ref", "expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_secret_grants_org_service_deployment_idx"
    ON "runtime_app_secret_grants" ("organization_id", "service_id", "deployment_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_owned_secrets" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "environment_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "service_id" uuid NOT NULL,
    "name" text NOT NULL,
    "value_ciphertext" text NOT NULL,
    "size_bytes" integer NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_by" text,
    "rotated_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_owned_secrets_name_check"
        CHECK (char_length("name") BETWEEN 1 AND 128),
    CONSTRAINT "runtime_app_owned_secrets_size_bytes_check"
        CHECK ("size_bytes" BETWEEN 1 AND 65536),
    CONSTRAINT "runtime_app_owned_secrets_version_check"
        CHECK ("version" >= 1),
    CONSTRAINT "runtime_app_owned_secrets_status_check"
        CHECK ("status" IN ('active', 'revoked')),
    CONSTRAINT "runtime_app_owned_secrets_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_owned_secrets_scope_name_uidx"
    ON "runtime_app_owned_secrets" ("organization_id", "project_id", "environment_id", "service_id", "name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_owned_secrets_org_service_status_idx"
    ON "runtime_app_owned_secrets" ("organization_id", "service_id", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_owned_secret_bindings" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "environment_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "secret_id" uuid NOT NULL REFERENCES "runtime_app_owned_secrets"("id") ON DELETE CASCADE,
    "secret_ref" text NOT NULL,
    "name" text NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "expires_at" timestamp with time zone,
    "created_by" text,
    "revoked_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_owned_secret_bindings_secret_ref_check"
        CHECK (char_length("secret_ref") BETWEEN 1 AND 300),
    CONSTRAINT "runtime_app_owned_secret_bindings_name_check"
        CHECK (char_length("name") BETWEEN 1 AND 128),
    CONSTRAINT "runtime_app_owned_secret_bindings_status_check"
        CHECK ("status" IN ('active', 'revoked', 'expired'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_owned_secret_bindings_scope_status_idx"
    ON "runtime_app_owned_secret_bindings" ("organization_id", "service_id", "deployment_id", "status");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_owned_secret_bindings_active_uidx"
    ON "runtime_app_owned_secret_bindings" ("organization_id", "service_id", "deployment_id", "secret_ref")
    WHERE "status" = 'active';
--> statement-breakpoint

ALTER TABLE "runtime_app_secret_leases"
    ADD COLUMN IF NOT EXISTS "secret_version" integer;
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_leases"
    ADD COLUMN IF NOT EXISTS "binding_id" uuid;
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_leases"
    DROP CONSTRAINT IF EXISTS "runtime_app_secret_leases_secret_version_check";
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_leases"
    ADD CONSTRAINT "runtime_app_secret_leases_secret_version_check"
    CHECK ("secret_version" IS NULL OR "secret_version" >= 1);
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_leases"
    DROP CONSTRAINT IF EXISTS "runtime_app_secret_leases_secret_kind_check";
--> statement-breakpoint
ALTER TABLE "runtime_app_secret_leases"
    ADD CONSTRAINT "runtime_app_secret_leases_secret_kind_check"
    CHECK ("secret_kind" IN ('environment_variable', 'secret_reference', 'external_provider', 'platform_secret', 'app_owned'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_secret_leases_binding_idx"
    ON "runtime_app_secret_leases" ("binding_id");
