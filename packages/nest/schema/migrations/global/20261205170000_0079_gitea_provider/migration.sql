-- 0079_gitea_provider.sql
-- Gitea source provider: accounts, their signed webhooks and a durable delivery ledger.
--
-- ── WHY THE LOGIN IS STORED ────────────────────────────────────────────────
-- Gitea's git-over-HTTP authentication is Basic auth with a real username and
-- the access token as the password (`oauth2` is the documented fallback for
-- token-only setups). `GET /api/v1/user` returns the login during account
-- validation; storing it lets a private clone authenticate without guessing.
--
-- ── WHY A SEPARATE LEDGER ─────────────────────────────────────────────────
-- `gitea_webhook_events` is keyed to a Gitea account row. Reusing the GitHub or
-- GitLab ledger would mix three providers' idempotency namespaces and claim an
-- owner a delivery does not have. The DEPLOYMENT path is shared: fleet verifies
-- and claims the delivery, then hands the event to the same runtime trigger
-- registry the GitHub and GitLab webhooks use.
--
-- ── ENCRYPTION ────────────────────────────────────────────────────────────
-- `access_token` and `webhook_secret` are `text` here because `encryptedText`
-- is a Drizzle custom type: encryption happens in `toDriver`/`fromDriver`, so
-- the columns store ciphertext while the app sees plaintext. Existing rows do
-- not exist; every account starts with `webhook_secret` NULL, and the webhook
-- guard fails CLOSED until one is set.
CREATE TABLE IF NOT EXISTS "gitea_apps" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "name" text NOT NULL,
    "url" text NOT NULL,
    "username" text,
    "access_token" text NOT NULL,
    "webhook_secret" text,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone NOT NULL,
    "updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "gitea_apps_created_at_idx"
    ON "gitea_apps" ("created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "gitea_webhook_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "gitea_app_id" uuid REFERENCES "gitea_apps"("id") ON DELETE CASCADE,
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
CREATE UNIQUE INDEX IF NOT EXISTS "gitea_webhook_events_delivery_id_uniq_idx"
    ON "gitea_webhook_events" ("delivery_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "gitea_webhook_events_app_id_idx"
    ON "gitea_webhook_events" ("gitea_app_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "gitea_webhook_events_created_at_idx"
    ON "gitea_webhook_events" ("created_at");
