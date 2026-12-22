-- 0380_heartbeat_notification_deliveries.sql
-- Heartbeat monitor notification delivery ledger: per-transition/per-channel
-- delivery state with deterministic delivery event ids, bounded retry backoff
-- metadata, claim leases and persisted not_configured refusals.
--
-- Every object is created conditionally so a restored volume that kept the DDL
-- can re-run this migration safely. channel_id and route_id are soft references
-- so deleting a channel/route leaves the ledger row explaining the outcome.

CREATE TABLE IF NOT EXISTS "heartbeat_notification_deliveries" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "monitor_id" uuid NOT NULL,
    "event_id" uuid NOT NULL,
    "delivery_event_id" uuid NOT NULL,
    "kind" text NOT NULL,
    "channel_id" uuid,
    "route_id" uuid,
    "status" text DEFAULT 'pending' NOT NULL,
    "title" text NOT NULL,
    "body" text NOT NULL,
    "link" text,
    "attempts" integer DEFAULT 0 NOT NULL,
    "next_attempt_at" timestamp with time zone,
    "claim_owner" text,
    "claim_expires_at" timestamp with time zone,
    "last_error" text,
    "status_code" integer,
    "delivered_at" timestamp with time zone,
    "occurred_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "heartbeat_notification_deliveries_kind_check"
        CHECK ("kind" IN ('late', 'down', 'recovered', 'test')),
    CONSTRAINT "heartbeat_notification_deliveries_status_check"
        CHECK ("status" IN ('pending', 'delivered', 'failed', 'suppressed', 'not_configured')),
    CONSTRAINT "heartbeat_notification_deliveries_title_check"
        CHECK (char_length("title") BETWEEN 1 AND 500),
    CONSTRAINT "heartbeat_notification_deliveries_body_check"
        CHECK (char_length("body") <= 4000),
    CONSTRAINT "heartbeat_notification_deliveries_link_check"
        CHECK ("link" IS NULL OR char_length("link") <= 2000),
    CONSTRAINT "heartbeat_notification_deliveries_attempts_check"
        CHECK ("attempts" >= 0 AND "attempts" <= 100),
    CONSTRAINT "heartbeat_notification_deliveries_error_check"
        CHECK ("last_error" IS NULL OR char_length("last_error") <= 1000),
    CONSTRAINT "heartbeat_notification_deliveries_status_code_check"
        CHECK ("status_code" IS NULL OR ("status_code" >= 100 AND "status_code" <= 599)),
    CONSTRAINT "heartbeat_notification_deliveries_claim_check"
        CHECK (
            ("claim_owner" IS NULL AND "claim_expires_at" IS NULL)
            OR ("claim_owner" IS NOT NULL AND "claim_expires_at" IS NOT NULL)
        ),
    CONSTRAINT "heartbeat_notification_deliveries_monitor_id_heartbeat_monitors_id_fk"
        FOREIGN KEY ("monitor_id") REFERENCES "heartbeat_monitors"("id") ON DELETE cascade
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "heartbeat_notification_deliveries_event_channel_uniq"
    ON "heartbeat_notification_deliveries" ("event_id", "channel_id");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "heartbeat_notification_deliveries_unrouted_event_uniq"
    ON "heartbeat_notification_deliveries" ("event_id")
    WHERE "channel_id" IS NULL;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "heartbeat_notification_deliveries_delivery_event_uniq"
    ON "heartbeat_notification_deliveries" ("delivery_event_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "heartbeat_notification_deliveries_org_monitor_created_idx"
    ON "heartbeat_notification_deliveries" ("organization_id", "monitor_id", "created_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "heartbeat_notification_deliveries_status_due_idx"
    ON "heartbeat_notification_deliveries" ("status", "next_attempt_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "heartbeat_notification_deliveries_claim_idx"
    ON "heartbeat_notification_deliveries" ("status", "next_attempt_at", "claim_expires_at");
