-- 0345_service_accounts.sql
-- H06: service accounts, their rotatable bearer tokens and scoped memberships.
--
-- Non-human identities live in `service_accounts`; active bearers are SHA-256 hashes
-- in `service_account_tokens` (the raw token is shown once); `service_account_memberships`
-- grants a service account a role on a project, group or environment. Soft revocation
-- (`revoked_at`) keeps token rows for the audit trail.
--
-- Idempotency: tables use IF NOT EXISTS, FKs are dropped and re-added by name, and
-- indexes use IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS "service_accounts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "name" text NOT NULL,
    "description" text,
    "role" text NOT NULL,
    "status" text NOT NULL DEFAULT 'active',
    "created_by" text,
    "expires_at" timestamp,
    "revoked_at" timestamp,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "service_accounts_status_check"
        CHECK ("status" IN ('active', 'revoked'))
);
--> statement-breakpoint

ALTER TABLE "service_accounts"
    DROP CONSTRAINT IF EXISTS "service_accounts_organization_id_fkey";
--> statement-breakpoint

ALTER TABLE "service_accounts"
    ADD CONSTRAINT "service_accounts_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_accounts_organization_id_idx"
    ON "service_accounts" ("organization_id");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "service_accounts_org_name_live_uidx"
    ON "service_accounts" ("organization_id", "name")
    WHERE "revoked_at" IS NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "service_account_tokens" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "service_account_id" uuid NOT NULL,
    "name" text,
    "token_prefix" text NOT NULL,
    "token_hash" text NOT NULL,
    "role" text NOT NULL,
    "expires_at" timestamp NOT NULL,
    "rotated_from_id" uuid,
    "revoked_at" timestamp,
    "last_used_at" timestamp,
    "created_by" text,
    "created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint

ALTER TABLE "service_account_tokens"
    DROP CONSTRAINT IF EXISTS "service_account_tokens_service_account_id_fkey";
--> statement-breakpoint

ALTER TABLE "service_account_tokens"
    ADD CONSTRAINT "service_account_tokens_service_account_id_fkey"
    FOREIGN KEY ("service_account_id") REFERENCES "service_accounts"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "service_account_tokens_hash_uidx"
    ON "service_account_tokens" ("token_hash");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_account_tokens_service_account_id_idx"
    ON "service_account_tokens" ("service_account_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_account_tokens_active_idx"
    ON "service_account_tokens" ("service_account_id")
    WHERE "revoked_at" IS NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "service_account_memberships" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "service_account_id" uuid NOT NULL,
    "scope_type" text NOT NULL,
    "scope_id" text NOT NULL,
    "role" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "service_account_memberships_scope_type_check"
        CHECK ("scope_type" IN ('project', 'group', 'environment'))
);
--> statement-breakpoint

ALTER TABLE "service_account_memberships"
    DROP CONSTRAINT IF EXISTS "service_account_memberships_service_account_id_fkey";
--> statement-breakpoint

ALTER TABLE "service_account_memberships"
    ADD CONSTRAINT "service_account_memberships_service_account_id_fkey"
    FOREIGN KEY ("service_account_id") REFERENCES "service_accounts"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "service_account_memberships_scope_uidx"
    ON "service_account_memberships" ("service_account_id", "scope_type", "scope_id");
--> statement-breakpoint
