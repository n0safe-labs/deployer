-- 0393_cluster_setup.sql
-- I06 F1: persisted cluster setup spec revisions, one-time signed join
-- capabilities and the cluster signing keys.
--
-- Idempotent for restored volumes. No raw join code is stored: only the
-- SHA-256 token hash and non-secret metadata. The signing key private PEM is
-- sealed through the schema `encryptedText` codec and stored as text.

CREATE TABLE IF NOT EXISTS "cluster_spec_revisions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "cluster_id" text NOT NULL,
    "revision" integer NOT NULL,
    "name" text NOT NULL,
    "founder_addrs" jsonb NOT NULL,
    "database_mode" text NOT NULL,
    "dashboard_enabled" boolean NOT NULL,
    "role_policy" jsonb NOT NULL,
    "spec_hash" text NOT NULL,
    "signature" text NOT NULL,
    "signed_at" timestamptz NOT NULL,
    "created_by" text NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "cluster_spec_revisions_revision_check"
        CHECK ("revision" >= 1),
    CONSTRAINT "cluster_spec_revisions_name_check"
        CHECK (char_length("name") >= 1),
    CONSTRAINT "cluster_spec_revisions_database_mode_check"
        CHECK ("database_mode" IN ('managed', 'external', 'unknown')),
    CONSTRAINT "cluster_spec_revisions_founder_addrs_check"
        CHECK (jsonb_typeof("founder_addrs") = 'array'),
    CONSTRAINT "cluster_spec_revisions_role_policy_check"
        CHECK (jsonb_typeof("role_policy") = 'object'),
    CONSTRAINT "cluster_spec_revisions_spec_hash_check"
        CHECK ("spec_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cluster_spec_revisions_cluster_revision_uidx"
    ON "cluster_spec_revisions" ("cluster_id", "revision");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_spec_revisions_cluster_revision_idx"
    ON "cluster_spec_revisions" ("cluster_id", "revision" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_join_capabilities" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "jti" text NOT NULL,
    "cluster_id" text NOT NULL,
    "spec_revision" integer NOT NULL,
    "role_cap" text NOT NULL,
    "founder_addrs" jsonb NOT NULL,
    "token_hash" text NOT NULL,
    "status" text DEFAULT 'issued' NOT NULL,
    "expires_at" timestamptz NOT NULL,
    "used_at" timestamptz,
    "used_by_node_id" text,
    "issued_by" text NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "metadata" jsonb,
    CONSTRAINT "cluster_join_capabilities_role_cap_check"
        CHECK ("role_cap" IN ('worker', 'manager')),
    CONSTRAINT "cluster_join_capabilities_status_check"
        CHECK ("status" IN ('issued', 'used', 'revoked', 'expired')),
    CONSTRAINT "cluster_join_capabilities_spec_revision_check"
        CHECK ("spec_revision" >= 1),
    CONSTRAINT "cluster_join_capabilities_founder_addrs_check"
        CHECK (jsonb_typeof("founder_addrs") = 'array'),
    CONSTRAINT "cluster_join_capabilities_token_hash_check"
        CHECK ("token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cluster_join_capabilities_jti_uidx"
    ON "cluster_join_capabilities" ("jti");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cluster_join_capabilities_token_hash_uidx"
    ON "cluster_join_capabilities" ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_join_capabilities_cluster_status_idx"
    ON "cluster_join_capabilities" ("cluster_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_join_capabilities_expires_at_idx"
    ON "cluster_join_capabilities" ("expires_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_setup_signing_keys" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "kid" text NOT NULL,
    "algorithm" text DEFAULT 'Ed25519' NOT NULL,
    "public_key_jwk" jsonb NOT NULL,
    "private_key_pem" text NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "rotated_at" timestamptz,
    CONSTRAINT "cluster_setup_signing_keys_status_check"
        CHECK ("status" IN ('active', 'previous', 'revoked'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cluster_setup_signing_keys_kid_uidx"
    ON "cluster_setup_signing_keys" ("kid");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_setup_signing_keys_status_idx"
    ON "cluster_setup_signing_keys" ("status");
