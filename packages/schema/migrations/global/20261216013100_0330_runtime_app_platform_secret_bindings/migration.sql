-- 0330_runtime_app_platform_secret_bindings.sql
-- H03: platform-secret version retirement status, workload platform-secret
-- bindings with sealed references, and workload step-up proofs. Idempotent for
-- restored volumes. No plaintext secret, token or credential columns.

ALTER TABLE "platform_secret_versions"
    ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'active' NOT NULL;
--> statement-breakpoint
ALTER TABLE "platform_secret_versions"
    ADD COLUMN IF NOT EXISTS "retired_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "platform_secret_versions"
    ADD COLUMN IF NOT EXISTS "retired_by" text;
--> statement-breakpoint
ALTER TABLE "platform_secret_versions"
    DROP CONSTRAINT IF EXISTS "platform_secret_versions_status_check";
--> statement-breakpoint
ALTER TABLE "platform_secret_versions"
    ADD CONSTRAINT "platform_secret_versions_status_check"
    CHECK ("status" IN ('active', 'retired'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_secret_versions_secret_status_idx"
    ON "platform_secret_versions" ("secret_id", "status");
--> statement-breakpoint

-- The 0309 trigger stays attached; replace the body so active -> retired is
-- the only allowed update and every immutable/sealed column stays unchanged.
CREATE OR REPLACE FUNCTION "platform_secret_versions_immutable"()
RETURNS trigger AS $$
BEGIN
    IF NOT (
        NEW."id" IS NOT DISTINCT FROM OLD."id"
        AND NEW."secret_id" IS NOT DISTINCT FROM OLD."secret_id"
        AND NEW."version" IS NOT DISTINCT FROM OLD."version"
        AND NEW."kind" IS NOT DISTINCT FROM OLD."kind"
        AND NEW."value_ciphertext" IS NOT DISTINCT FROM OLD."value_ciphertext"
        AND NEW."size_bytes" IS NOT DISTINCT FROM OLD."size_bytes"
        AND NEW."origin" IS NOT DISTINCT FROM OLD."origin"
        AND NEW."metadata" IS NOT DISTINCT FROM OLD."metadata"
        AND NEW."created_by" IS NOT DISTINCT FROM OLD."created_by"
        AND NEW."created_at" IS NOT DISTINCT FROM OLD."created_at"
    ) THEN
        RAISE EXCEPTION 'platform_secret_versions rows are immutable';
    END IF;
    IF NEW."status" IS NOT DISTINCT FROM OLD."status" THEN
        IF NEW."retired_at" IS DISTINCT FROM OLD."retired_at"
           OR NEW."retired_by" IS DISTINCT FROM OLD."retired_by" THEN
            RAISE EXCEPTION 'platform_secret_versions rows are immutable';
        END IF;
        RETURN NEW;
    END IF;
    IF NOT (OLD."status" = 'active' AND NEW."status" = 'retired') THEN
        RAISE EXCEPTION 'platform_secret_versions rows are immutable';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_platform_secret_bindings" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text,
    "workload_id" text,
    "grant_id" uuid REFERENCES "runtime_app_secret_grants"("id") ON DELETE SET NULL,
    "platform_secret_id" uuid NOT NULL REFERENCES "platform_secrets"("id") ON DELETE CASCADE,
    "platform_secret_key" text NOT NULL,
    "version_mode" text DEFAULT 'pinned' NOT NULL,
    "pinned_version" integer,
    "sealed_reference_ciphertext" text NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "expires_at" timestamp with time zone,
    "rotated_at" timestamp with time zone,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_by" text,
    "revoked_by" text,
    "revoked_at" timestamp with time zone,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_platform_secret_bindings_version_mode_check"
        CHECK ("version_mode" IN ('pinned', 'latest')),
    CONSTRAINT "runtime_app_platform_secret_bindings_pinned_version_check"
        CHECK ("pinned_version" IS NULL OR "pinned_version" >= 1),
    CONSTRAINT "runtime_app_platform_secret_bindings_pinned_required_check"
        CHECK ("version_mode" <> 'pinned' OR "pinned_version" IS NOT NULL),
    CONSTRAINT "runtime_app_platform_secret_bindings_status_check"
        CHECK ("status" IN ('active', 'revoked', 'expired')),
    CONSTRAINT "runtime_app_platform_secret_bindings_revision_check"
        CHECK ("revision" >= 1),
    CONSTRAINT "runtime_app_platform_secret_bindings_platform_secret_key_check"
        CHECK (char_length("platform_secret_key") BETWEEN 1 AND 200),
    CONSTRAINT "runtime_app_platform_secret_bindings_metadata_check"
        CHECK (jsonb_typeof("metadata") = 'object')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_platform_secret_bindings_org_service_status_idx"
    ON "runtime_app_platform_secret_bindings" ("organization_id", "service_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_platform_secret_bindings_platform_secret_idx"
    ON "runtime_app_platform_secret_bindings" ("platform_secret_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_platform_secret_bindings_expires_idx"
    ON "runtime_app_platform_secret_bindings" ("expires_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_platform_secret_bindings_active_uidx"
    ON "runtime_app_platform_secret_bindings" ("organization_id", "service_id", COALESCE("deployment_id", ''), "platform_secret_id")
    WHERE "status" = 'active';
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_step_up_proofs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "credential_jti" text,
    "principal_hash" text NOT NULL,
    "action" text NOT NULL,
    "resource_ref" text NOT NULL,
    "token_hash" text NOT NULL,
    "nonce" text NOT NULL,
    "status" text DEFAULT 'issued' NOT NULL,
    "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "used_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT "runtime_app_step_up_proofs_action_check"
        CHECK ("action" IN ('secret.resolve', 'secret.bind', 'secret.reveal')),
    CONSTRAINT "runtime_app_step_up_proofs_action_length_check"
        CHECK (char_length("action") BETWEEN 1 AND 64),
    CONSTRAINT "runtime_app_step_up_proofs_status_check"
        CHECK ("status" IN ('issued', 'used', 'expired', 'revoked')),
    CONSTRAINT "runtime_app_step_up_proofs_resource_ref_check"
        CHECK (char_length("resource_ref") BETWEEN 1 AND 300),
    CONSTRAINT "runtime_app_step_up_proofs_metadata_check"
        CHECK (jsonb_typeof("metadata") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_step_up_proofs_token_hash_uidx"
    ON "runtime_app_step_up_proofs" ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_step_up_proofs_org_service_deployment_status_idx"
    ON "runtime_app_step_up_proofs" ("organization_id", "service_id", "deployment_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_step_up_proofs_status_expires_idx"
    ON "runtime_app_step_up_proofs" ("status", "expires_at");
