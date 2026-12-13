-- 0174_chatops_connections.sql
-- C09: ChatOps connections (Slack / Discord / Teams) and the invocation
-- ledger. Credentials are sealed columns on the connection row — there is
-- deliberately NO separate credentials table.
--
-- ── WHY SECRETS ARE SEALED COLUMNS ─────────────────────────────────────────
-- `signing_secret` and `bot_token` hold the `encryptedText` codec envelope
-- (`enc:v1:…`), so a backup or a shell SELECT sees ciphertext. One
-- connection is one workspace's credential set, created, rotated and
-- disabled together; a 1:1 credentials table would only add a second
-- lifecycle. `public_key` (Discord Ed25519) and `app_id` are public values
-- and stay plain text.
--
-- ── WHY SOFT REFERENCES AND TWO SWITCHES ───────────────────────────────────
-- `project_id` has no FK: projects are project-owned, and deleting one must
-- not cascade a connection's sealed credentials and history away. The
-- service enforces scope coherence (platform <=> no project). `status` is
-- what the last verification proved; `is_enabled` is the operator kill
-- switch — a connected bot can still be switched off, and the two must not
-- be conflated.
--
-- ── WHY THE INVOCATION LEDGER ──────────────────────────────────────────────
-- `provider_event_id` is unique per connection because providers retry
-- deliveries: that key turns a retry into an idempotent no-op. Refused
-- commands are rows (`refused`, `not_configured`, `unauthorized`) because
-- "it arrived and was refused" is evidence. `payload` is the redacted
-- event only.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still
-- has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "chatops_connections" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "scope" text DEFAULT 'platform' NOT NULL,
    "project_id" uuid,
    "provider" text NOT NULL,
    "name" text NOT NULL,
    "workspace_id" text NOT NULL,
    "signing_secret" text,
    "bot_token" text,
    "public_key" text,
    "app_id" text,
    "status" text DEFAULT 'not_configured' NOT NULL,
    "capabilities" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "user_mappings" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "is_enabled" boolean DEFAULT true NOT NULL,
    "last_verified_at" timestamp with time zone,
    "created_by" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "chatops_connections_created_by_fk"
        FOREIGN KEY ("created_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "chatops_connections_scope_check"
        CHECK ("scope" IN ('platform', 'project')),
    CONSTRAINT "chatops_connections_provider_check"
        CHECK ("provider" IN ('slack', 'discord', 'teams')),
    CONSTRAINT "chatops_connections_status_check"
        CHECK ("status" IN ('not_configured', 'unauthorized', 'connected', 'error', 'disabled')),
    CONSTRAINT "chatops_connections_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "chatops_connections_org_provider_workspace_uidx"
    ON "chatops_connections" ("organization_id", "provider", "workspace_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "chatops_connections_org_idx"
    ON "chatops_connections" ("organization_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "chatops_connections_provider_idx"
    ON "chatops_connections" ("provider");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "chatops_invocations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "connection_id" uuid NOT NULL,
    "provider_event_id" text NOT NULL,
    "command" text NOT NULL,
    "external_user_id" text,
    "channel_id" text,
    "status" text NOT NULL,
    "result_summary" text,
    "error" text,
    "payload" jsonb,
    "invoked_at" timestamp with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "chatops_invocations_connection_id_fk"
        FOREIGN KEY ("connection_id") REFERENCES "chatops_connections"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "chatops_invocations_status_check"
        CHECK ("status" IN ('received', 'authorized', 'running', 'succeeded', 'failed', 'refused', 'not_configured', 'unauthorized'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "chatops_invocations_connection_event_uidx"
    ON "chatops_invocations" ("connection_id", "provider_event_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "chatops_invocations_connection_created_idx"
    ON "chatops_invocations" ("connection_id", "created_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "chatops_invocations_status_created_idx"
    ON "chatops_invocations" ("status", "created_at");
