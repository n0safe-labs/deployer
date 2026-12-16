-- 0289_runtime_app_peer_auth.sql
-- G05: peer workload authentication grants, signing keys, revocations and
-- per-grant audience bindings.
--
-- ── WHY THESE TABLES ────────────────────────────────────────────────────────
-- A peer grant authorizes one source service to mint a short-lived signed peer
-- workload assertion for one target service inside one tenant. Signing keys are
-- derived from the platform secret ring, so only a key hash is persisted and no
-- plaintext secret column exists. Revocations cover a whole grant, one key, a
-- service/deployment or one assertion jti. Audience bindings are separate rows
-- so a grant can be narrowed to explicit audiences and listed efficiently.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Tables, constraints and indexes are created conditionally so a restored
-- volume that kept the DDL but lost the migration journal can re-run this
-- safely.

CREATE TABLE IF NOT EXISTS "runtime_app_peer_grants" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "source_service_id" uuid NOT NULL,
    "target_service_id" uuid NOT NULL,
    "allowed_scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "allowed_audiences" jsonb DEFAULT '["peer"]'::jsonb NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "expires_at" timestamp with time zone,
    "created_by" text,
    "reason" text,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_peer_grants_status_check"
        CHECK ("status" IN ('active', 'revoked')),
    CONSTRAINT "runtime_app_peer_grants_revision_check"
        CHECK ("revision" >= 1),
    CONSTRAINT "runtime_app_peer_grants_source_target_check"
        CHECK ("source_service_id" <> "target_service_id"),
    CONSTRAINT "runtime_app_peer_grants_allowed_scopes_array_check"
        CHECK (jsonb_typeof("allowed_scopes") = 'array'),
    CONSTRAINT "runtime_app_peer_grants_allowed_audiences_array_check"
        CHECK (jsonb_typeof("allowed_audiences") = 'array')
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_peer_grants_active_pair_uidx"
    ON "runtime_app_peer_grants" (
        "organization_id",
        "source_service_id",
        "target_service_id",
        COALESCE("environment_id", '00000000-0000-0000-0000-000000000000'::uuid)
    )
    WHERE "status" = 'active';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_peer_grants_org_source_idx"
    ON "runtime_app_peer_grants" ("organization_id", "source_service_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_peer_grants_org_target_idx"
    ON "runtime_app_peer_grants" ("organization_id", "target_service_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_peer_grants_org_project_idx"
    ON "runtime_app_peer_grants" ("organization_id", "project_id", "environment_id");

CREATE TABLE IF NOT EXISTS "runtime_app_peer_keys" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "grant_id" uuid NOT NULL REFERENCES "runtime_app_peer_grants"("id") ON DELETE CASCADE,
    "source_service_id" uuid NOT NULL,
    "target_service_id" uuid NOT NULL,
    "key_id" text NOT NULL,
    "key_hash" text NOT NULL,
    "algorithm" text DEFAULT 'hmac-sha256' NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "generation" integer DEFAULT 1 NOT NULL,
    "not_before" timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at" timestamp with time zone,
    "metadata" jsonb,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_peer_keys_status_check"
        CHECK ("status" IN ('active', 'retired', 'revoked')),
    CONSTRAINT "runtime_app_peer_keys_algorithm_check"
        CHECK ("algorithm" IN ('hmac-sha256')),
    CONSTRAINT "runtime_app_peer_keys_generation_check"
        CHECK ("generation" >= 1),
    CONSTRAINT "runtime_app_peer_keys_key_id_check"
        CHECK (char_length("key_id") BETWEEN 1 AND 200),
    CONSTRAINT "runtime_app_peer_keys_key_hash_check"
        CHECK (char_length("key_hash") BETWEEN 32 AND 128)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_peer_keys_key_id_uidx"
    ON "runtime_app_peer_keys" ("key_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_peer_keys_grant_generation_uidx"
    ON "runtime_app_peer_keys" ("grant_id", "generation");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_peer_keys_grant_status_idx"
    ON "runtime_app_peer_keys" ("grant_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_peer_keys_org_service_idx"
    ON "runtime_app_peer_keys" ("organization_id", "source_service_id", "status");

CREATE TABLE IF NOT EXISTS "runtime_app_peer_revocations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "grant_id" uuid REFERENCES "runtime_app_peer_grants"("id") ON DELETE CASCADE,
    "key_id" text,
    "service_id" uuid,
    "deployment_id" text,
    "credential_jti" text,
    "revoked_at" timestamp with time zone DEFAULT now() NOT NULL,
    "revoked_by" text,
    "reason" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_peer_revocations_selector_check"
        CHECK ("grant_id" IS NOT NULL OR "key_id" IS NOT NULL OR "service_id" IS NOT NULL OR "deployment_id" IS NOT NULL OR "credential_jti" IS NOT NULL)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_peer_revocations_uidx"
    ON "runtime_app_peer_revocations" (
        "organization_id",
        COALESCE("grant_id", '00000000-0000-0000-0000-000000000000'::uuid),
        COALESCE("key_id", ''),
        COALESCE("credential_jti", '')
    );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_peer_revocations_org_revoked_idx"
    ON "runtime_app_peer_revocations" ("organization_id", "revoked_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_peer_revocations_grant_idx"
    ON "runtime_app_peer_revocations" ("grant_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_peer_revocations_jti_idx"
    ON "runtime_app_peer_revocations" ("organization_id", "credential_jti")
    WHERE "credential_jti" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "runtime_app_peer_audiences" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "grant_id" uuid NOT NULL REFERENCES "runtime_app_peer_grants"("id") ON DELETE CASCADE,
    "audience" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_peer_audiences_audience_check"
        CHECK (char_length("audience") BETWEEN 1 AND 200)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_peer_audiences_grant_audience_uidx"
    ON "runtime_app_peer_audiences" ("grant_id", "audience");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_peer_audiences_audience_idx"
    ON "runtime_app_peer_audiences" ("audience");
