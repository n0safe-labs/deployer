-- 0082_cloud_provisioning.sql
-- Hetzner Cloud and DigitalOcean node provisioning.
--
-- ── ACCOUNTS ─────────────────────────────────────────────────────────────
-- One row per provider account. `api_token` is `text` at rest because
-- `encryptedText` is a Drizzle custom type: the codec seals on write and opens
-- on read, so the database stores ciphertext while the service sees the token.
-- The read model never carries this column: only `CloudAccountsService` maps a
-- row to a view, and the view has no credential field.
CREATE TABLE IF NOT EXISTS "cloud_accounts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "provider" text NOT NULL,
    "label" text NOT NULL,
    "api_token" text NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- One account per provider and label. A concurrent create hits this index and
-- the service reports it as a conflict instead of creating a second credential.
CREATE UNIQUE INDEX IF NOT EXISTS "cloud_accounts_provider_label_unique"
    ON "cloud_accounts" ("provider", "label");
--> statement-breakpoint

-- ── SERVERS ──────────────────────────────────────────────────────────────
-- The row is written BEFORE the provider call so a crashed request still
-- leaves a `requested` row an operator can see. `provider_server_id` is the
-- provider's own id; `status` is requested | creating | running | failed |
-- destroyed and `last_error` is the operator-facing reason a step failed.
--
-- `ON DELETE RESTRICT` on the account is deliberate: deleting an account that
-- still has server rows would orphan the only record of what the platform
-- owns. The account service refuses the delete with a named conflict.
CREATE TABLE IF NOT EXISTS "cloud_servers" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "account_id" uuid NOT NULL REFERENCES "cloud_accounts"("id") ON DELETE RESTRICT,
    "provider" text NOT NULL,
    "provider_server_id" text,
    "name" text NOT NULL,
    "region" text NOT NULL,
    "size" text NOT NULL,
    "image" text NOT NULL,
    "ssh_key_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "status" text DEFAULT 'requested' NOT NULL,
    "last_error" text,
    "ipv4" text,
    "ipv6" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "destroyed_at" timestamp with time zone
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cloud_servers_account_idx"
    ON "cloud_servers" ("account_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cloud_servers_status_idx"
    ON "cloud_servers" ("status");
--> statement-breakpoint

-- Two rows cannot claim the same remote machine. PostgreSQL unique indexes
-- treat NULLs as distinct, so rows that have not reached the provider yet are
-- allowed (and every real provider id stays unique per provider).
CREATE UNIQUE INDEX IF NOT EXISTS "cloud_servers_provider_server_unique"
    ON "cloud_servers" ("provider", "provider_server_id");
