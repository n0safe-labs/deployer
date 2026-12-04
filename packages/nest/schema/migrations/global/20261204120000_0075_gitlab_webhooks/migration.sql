-- 0075_gitlab_webhooks.sql
-- GitLab inbound webhooks: a per-account signing token and a durable delivery ledger.
--
-- ── WHY THE TOKEN IS A COLUMN, NOT APP CONFIG ──────────────────────────────
-- A GitLab webhook is configured per project, and each custom webhook gets its
-- own secret token. Several GitLab accounts (gitlab.com + self-hosted) can exist
-- side by side, so the token belongs to the account whose projects it signs.
-- Nullable on purpose: accounts created before this migration must keep working
-- for cloning; the webhook guard fails CLOSED until a token is set.
--
-- ── WHY A SEPARATE LEDGER ─────────────────────────────────────────────────
-- `github_webhook_events` is keyed to a GitHub app row. Reusing it would make a
-- GitLab delivery claim a GitHub owner it does not have and mix two providers'
-- idempotency namespaces. The DEPLOYMENT path is still shared: fleet verifies and
-- claims the delivery, then hands the event to the same runtime trigger registry
-- the GitHub webhook uses.
--
-- ── ENCRYPTION ────────────────────────────────────────────────────────────
-- `webhook_secret` is `text` here because `encryptedText` is a Drizzle custom
-- type: encryption happens in `toDriver`/`fromDriver`, so the column stores
-- ciphertext while the app sees plaintext. Existing rows get NULL, not ''.
ALTER TABLE "gitlab_apps"
    ADD COLUMN IF NOT EXISTS "webhook_secret" text;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "gitlab_webhook_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "gitlab_app_id" uuid REFERENCES "gitlab_apps"("id") ON DELETE CASCADE,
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
CREATE UNIQUE INDEX IF NOT EXISTS "gitlab_webhook_events_delivery_id_uniq_idx"
    ON "gitlab_webhook_events" ("delivery_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "gitlab_webhook_events_app_id_idx"
    ON "gitlab_webhook_events" ("gitlab_app_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "gitlab_webhook_events_created_at_idx"
    ON "gitlab_webhook_events" ("created_at");
