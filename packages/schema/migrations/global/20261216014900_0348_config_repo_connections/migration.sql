-- 0348_config_repo_connections.sql
-- H07 feature 1: persisted, tenant-scoped configuration repository connections.
--
-- One row per named git remote an organization connects. The provider vocabulary
-- is a CHECK so the database stays honest while the contract validates it.
-- `access_token` is sealed by the schema's `encryptedText` codec and is never
-- returned by a read; `remote_url` is credential-free by validation.
--
-- IDEMPOTENCY: the table is created IF NOT EXISTS with its CHECK inline, and the
-- indexes use IF NOT EXISTS, so a restored volume that kept the DDL can re-run.

CREATE TABLE IF NOT EXISTS "config_repo_connections" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "name" text NOT NULL,
    "provider" text NOT NULL,
    "remote_url" text NOT NULL,
    "branch" text NOT NULL DEFAULT 'main',
    "access_token" text,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "config_repo_connections_provider_check"
        CHECK ("provider" IN ('github', 'gitlab', 'bitbucket', 'gitea', 'generic'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "config_repo_connections_organization_active_idx"
    ON "config_repo_connections" ("organization_id", "is_active");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "config_repo_connections_active_name_uidx"
    ON "config_repo_connections" ("organization_id", "name")
    WHERE "is_active" = true;
