-- 0078_bitbucket_provider.sql
-- Bitbucket Cloud source provider: workspace accounts, signed webhooks and a durable delivery ledger.
--
-- ── WHY THE WORKSPACE IS THE ACCOUNT ──────────────────────────────────────
-- Bitbucket Cloud has one host (`bitbucket.org`); repositories are addressed as
-- `<workspace>/<repo>`. There is no self-hosted instance URL to match against,
-- so the workspace slug is both the routing key for a webhook and the key the
-- runtime uses to pick the clone credential for a repository URL.
--
-- ── WHY TWO CREDENTIAL SHAPES ─────────────────────────────────────────────
-- `app_password` is HTTP Basic (username + password). `access_token` is a
-- repository/project/workspace access token: Bearer for the REST API and the
-- password for the static `x-token-auth` username over git HTTPS. Keeping the
-- shape explicit avoids guessing which username a stored secret needs.
--
-- ── WHY A SEPARATE LEDGER ─────────────────────────────────────────────────
-- `bitbucket_webhook_events` is keyed to a Bitbucket account row. Reusing the
-- GitHub or GitLab ledger would mix providers' idempotency namespaces and claim
-- an owner a delivery does not have. The DEPLOYMENT path is still shared:
-- fleet verifies and claims the delivery, then hands the event to the same
-- runtime trigger registry the other providers use.
--
-- ── ENCRYPTION ────────────────────────────────────────────────────────────
-- `access_token` and `webhook_secret` are `text` here because `encryptedText`
-- is a Drizzle custom type: encryption happens in `toDriver`/`fromDriver`, so
-- the columns store ciphertext while the app sees plaintext. `webhook_secret`
-- starts NULL on every account; the webhook guard fails CLOSED until one is set.
CREATE TABLE IF NOT EXISTS "bitbucket_apps" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "name" text NOT NULL,
    "workspace" text NOT NULL,
    "username" text,
    "auth_type" text DEFAULT 'app_password' NOT NULL,
    "access_token" text NOT NULL,
    "webhook_secret" text,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone NOT NULL,
    "updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "bitbucket_apps_created_at_idx"
    ON "bitbucket_apps" ("created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "bitbucket_apps_workspace_idx"
    ON "bitbucket_apps" ("workspace");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "bitbucket_webhook_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "bitbucket_app_id" uuid REFERENCES "bitbucket_apps"("id") ON DELETE CASCADE,
    "event" text NOT NULL,
    "delivery_id" text NOT NULL,
    "payload" jsonb NOT NULL,
    "processed" boolean DEFAULT false NOT NULL,
    "processed_at" timestamp with time zone,
    "error" text,
    "created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint

-- The unique index is the idempotency authority: the first INSERT claims the
-- delivery, and a retry conflicts (ON CONFLICT DO NOTHING) instead of deploying
-- twice. The other two indexes serve the account's last-delivery read.
CREATE UNIQUE INDEX IF NOT EXISTS "bitbucket_webhook_events_delivery_id_uniq_idx"
    ON "bitbucket_webhook_events" ("delivery_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "bitbucket_webhook_events_app_id_idx"
    ON "bitbucket_webhook_events" ("bitbucket_app_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "bitbucket_webhook_events_created_at_idx"
    ON "bitbucket_webhook_events" ("created_at");
