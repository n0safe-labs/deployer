-- 0365_status_page_subscribers_admin.sql
-- H10 F3: status-page subscriber administration. Adds operator suppressions
-- (page + channel + address hash unique, redacted hint only) and the
-- append-only administrative action ledger. Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "status_page_subscriber_suppressions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "status_page_id" uuid NOT NULL,
    "channel" text NOT NULL,
    "address_hash" text NOT NULL,
    "address_hint" text NOT NULL,
    "reason" text DEFAULT '' NOT NULL,
    "created_by" text,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "status_page_subscriber_suppressions_channel_check"
        CHECK ("channel" IN ('email', 'webhook')),
    CONSTRAINT "status_page_subscriber_suppressions_address_hash_check"
        CHECK ("address_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "status_page_subscriber_suppressions_reason_check"
        CHECK (char_length("reason") <= 500),
    CONSTRAINT "status_page_subscriber_suppressions_status_page_id_fk"
        FOREIGN KEY ("status_page_id") REFERENCES "status_pages"("id") ON DELETE CASCADE,
    CONSTRAINT "status_page_subscriber_suppressions_created_by_fkey"
        FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "status_page_subscriber_suppressions_page_channel_hash_uidx"
    ON "status_page_subscriber_suppressions" ("status_page_id", "channel", "address_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "status_page_subscriber_suppressions_page_created_idx"
    ON "status_page_subscriber_suppressions" ("status_page_id", "created_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "status_page_subscriber_admin_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "status_page_id" uuid NOT NULL,
    "subscriber_id" uuid,
    "action" text NOT NULL,
    "actor_user_id" text NOT NULL,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "status_page_subscriber_admin_events_action_check"
        CHECK ("action" IN ('verify', 'remove', 'resend_confirmation', 'suppress', 'unsuppress')),
    CONSTRAINT "status_page_subscriber_admin_events_detail_check"
        CHECK (jsonb_typeof("detail") = 'object' AND pg_column_size("detail") <= 4096),
    CONSTRAINT "status_page_subscriber_admin_events_actor_check"
        CHECK (char_length("actor_user_id") >= 1 AND char_length("actor_user_id") <= 200),
    CONSTRAINT "status_page_subscriber_admin_events_status_page_id_fk"
        FOREIGN KEY ("status_page_id") REFERENCES "status_pages"("id") ON DELETE CASCADE,
    CONSTRAINT "status_page_subscriber_admin_events_subscriber_id_fk"
        FOREIGN KEY ("subscriber_id") REFERENCES "status_page_subscribers"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "status_page_subscriber_admin_events_page_created_idx"
    ON "status_page_subscriber_admin_events" ("status_page_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "status_page_subscriber_admin_events_subscriber_created_idx"
    ON "status_page_subscriber_admin_events" ("subscriber_id", "created_at" DESC);
