-- 0309_platform_secrets.sql
-- G09 feature 2: tenant/platform named secrets with immutable sealed versions,
-- an audit ledger, and scoped webhooks with secret-rotation overlap grace.
--
-- ── WHY VERSIONS ARE A SEPARATE TABLE ───────────────────────────────────────
-- A named secret's current pointer (`platform_secrets.current_version`) can move
-- forward atomically while every prior version stays readable for history. The
-- version rows are sealed by the `encryptedText` codec and carry no update path;
-- the trigger refuses an in-place rewrite so history cannot be silently edited.
--
-- ── WHY THE AUDIT LEDGER IS LOCAL ───────────────────────────────────────────
-- Create, update, rotate, reveal and delete are recorded in the same database
-- transaction as the write, with actor and version but NEVER the value. The BFF
-- can still append its own platform audit event for console-level visibility.
--
-- ── WHY WEBHOOKS GAIN SCOPE + PREVIOUS SECRET ───────────────────────────────
-- A subscription may be project/environment scoped (null = platform-wide) and a
-- rotation keeps the previous HMAC secret sealed until a bounded grace expiry so
-- receivers can verify both signatures while they roll over.

CREATE TABLE IF NOT EXISTS "platform_secrets" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "key" text NOT NULL,
    "kind" text NOT NULL,
    "description" text,
    "current_version" integer DEFAULT 1 NOT NULL,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_by" text,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "row_version" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "platform_secrets_kind_check" CHECK ("kind" IN ('string', 'secret', 'file')),
    CONSTRAINT "platform_secrets_key_check" CHECK (char_length("key") BETWEEN 1 AND 200),
    CONSTRAINT "platform_secrets_scope_check" CHECK ("environment_id" IS NULL OR "project_id" IS NOT NULL),
    CONSTRAINT "platform_secrets_current_version_check" CHECK ("current_version" >= 1),
    CONSTRAINT "platform_secrets_row_version_check" CHECK ("row_version" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "platform_secrets_scope_key_uidx"
    ON "platform_secrets" (
        "organization_id",
        COALESCE("project_id", '00000000-0000-0000-0000-000000000000'::uuid),
        COALESCE("environment_id", '00000000-0000-0000-0000-000000000000'::uuid),
        "key"
    );
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "platform_secrets_org_idx"
    ON "platform_secrets" ("organization_id", "project_id", "environment_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "platform_secret_versions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "secret_id" uuid NOT NULL REFERENCES "platform_secrets"("id") ON DELETE CASCADE,
    "version" integer NOT NULL,
    "kind" text NOT NULL,
    "value_ciphertext" text NOT NULL,
    "size_bytes" integer NOT NULL,
    "origin" text DEFAULT 'create' NOT NULL,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "platform_secret_versions_kind_check" CHECK ("kind" IN ('string', 'secret', 'file')),
    CONSTRAINT "platform_secret_versions_origin_check" CHECK ("origin" IN ('create', 'update', 'rotate')),
    CONSTRAINT "platform_secret_versions_version_check" CHECK ("version" >= 1),
    CONSTRAINT "platform_secret_versions_size_check" CHECK ("size_bytes" >= 0 AND "size_bytes" <= 1048576)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "platform_secret_versions_secret_version_uidx"
    ON "platform_secret_versions" ("secret_id", "version");
--> statement-breakpoint

CREATE OR REPLACE FUNCTION "platform_secret_versions_immutable"()
RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'platform_secret_versions rows are immutable';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

DROP TRIGGER IF EXISTS "platform_secret_versions_no_update" ON "platform_secret_versions";
--> statement-breakpoint

CREATE TRIGGER "platform_secret_versions_no_update"
    BEFORE UPDATE ON "platform_secret_versions"
    FOR EACH ROW EXECUTE FUNCTION "platform_secret_versions_immutable"();
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "platform_secret_audit_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "secret_id" uuid REFERENCES "platform_secrets"("id") ON DELETE SET NULL,
    "organization_id" text NOT NULL,
    "action" text NOT NULL,
    "version" integer,
    "actor_id" text,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "platform_secret_audit_events_action_check" CHECK ("action" IN ('created', 'updated', 'rotated', 'revealed', 'deleted'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "platform_secret_audit_events_secret_created_idx"
    ON "platform_secret_audit_events" ("secret_id", "created_at");
--> statement-breakpoint

ALTER TABLE "webhook_subscriptions"
    ADD COLUMN IF NOT EXISTS "project_id" uuid;
--> statement-breakpoint

ALTER TABLE "webhook_subscriptions"
    ADD COLUMN IF NOT EXISTS "environment_id" uuid;
--> statement-breakpoint

ALTER TABLE "webhook_subscriptions"
    ADD COLUMN IF NOT EXISTS "previous_secret" text;
--> statement-breakpoint

ALTER TABLE "webhook_subscriptions"
    ADD COLUMN IF NOT EXISTS "previous_secret_expires_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "webhook_subscriptions"
    DROP CONSTRAINT IF EXISTS "webhook_subscriptions_scope_check";
--> statement-breakpoint

ALTER TABLE "webhook_subscriptions"
    ADD CONSTRAINT "webhook_subscriptions_scope_check"
    CHECK ("environment_id" IS NULL OR "project_id" IS NOT NULL);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "webhook_subscriptions_scope_idx"
    ON "webhook_subscriptions" ("project_id", "environment_id");
