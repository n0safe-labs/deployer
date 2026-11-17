-- ARCH-062: durable per-consumer cursors for the event outbox.
-- One row per (outbox row, named consumer) so a retried row skips consumers that already handled it.
CREATE TABLE IF NOT EXISTS "event_consumer_deliveries" (
	"outbox_id" uuid NOT NULL,
	"consumer" text NOT NULL,
	"delivered_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_consumer_deliveries_key" ON "event_consumer_deliveries" ("outbox_id","consumer");
