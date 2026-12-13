-- 0164_git_provider_connections.sql
-- C06 — the canonical git-provider connection (GitHub App private repos + provider parity).
--
-- ── WHAT THIS TABLE IS ─────────────────────────────────────────────────────
-- One row per provider account: the API base URL, the credentials (all sealed
-- by the `encryptedText` codec), the installation it resolved, the capabilities
-- the last probe actually proved, and the provider-side webhook it registered.
-- The new `/git-providers` surface reads and writes this row only; the legacy
-- `github_apps` / `gitlab_apps` / `bitbucket_apps` / `gitea_apps` rows are
-- mirrored by the connection store because the runtime clone-credential
-- resolvers and webhook guards still consume them. `legacy_app_id` records the
-- mirror, with no FK: cleaning a mirror must never delete the connection.
--
-- ── NO SECRET IS EVER RETURNED ─────────────────────────────────────────────
-- `private_key`, `client_secret`, `access_token` and `webhook_secret` hold the
-- codec envelope (`enc:v1:…`), so a backup or a shell SELECT sees ciphertext.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Conditional DDL in the 0148/0152 style, safe to re-run on a restored volume.

CREATE TABLE IF NOT EXISTS "git_provider_connections" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "name" text NOT NULL,
    "provider" text NOT NULL,
    "base_url" text NOT NULL,
    "auth_kind" text NOT NULL,
    "account_login" text,
    "username" text,
    "app_id" text,
    "client_id" text,
    "installation_id" text,
    "private_key" text,
    "client_secret" text,
    "access_token" text,
    "webhook_secret" text,
    "webhook_id" text,
    "webhook_url" text,
    "legacy_app_id" text,
    "capabilities" jsonb DEFAULT '{"repositoryRead":false,"branchRead":false,"webhookRegistration":false,"statusWrite":false,"checkRuns":false}'::jsonb NOT NULL,
    "status" text DEFAULT 'not_configured' NOT NULL,
    "status_detail" text,
    "last_probed_at" timestamp with time zone,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "git_provider_connections_created_by_fk"
        FOREIGN KEY ("created_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "git_provider_connections_provider_check"
        CHECK ("provider" IN ('github', 'gitlab', 'bitbucket', 'gitea')),
    CONSTRAINT "git_provider_connections_auth_kind_check"
        CHECK ("auth_kind" IN ('app', 'token', 'app_password')),
    CONSTRAINT "git_provider_connections_status_check"
        CHECK ("status" IN ('connected', 'not_configured', 'unauthorized', 'error'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "git_provider_connections_provider_name_uidx"
    ON "git_provider_connections" ("provider", "name");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "git_provider_connections_provider_idx"
    ON "git_provider_connections" ("provider");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "git_provider_connections_account_login_idx"
    ON "git_provider_connections" ("account_login");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "git_provider_connections_status_idx"
    ON "git_provider_connections" ("status");
