-- OBS-002: durable per-consumer cursors for the event outbox, plus a dead-letter table.
--
-- ── WHY THE CURSOR IS KEYED BY (consumer, stream) ───────────────────────────
-- A position is only meaningful for one subscription. `*` is the all-topics stream the named
-- registry consumes today; a topic-scoped subscriber must be able to sit at a different point
-- without moving the all-topics cursor. Keyed on the consumer alone, two subscriptions would
-- overwrite each other's position and silently skip events.
--
-- ── WHY `last_outbox_id` HAS NO FOREIGN KEY ─────────────────────────────────
-- The cursor is a POSITION in an append-only log, not a reference to a live row. The outbox is
-- pruned by retention, and a pruned row must not erase the consumer's place: deleting the cursor
-- would replay the entire retained backlog. The same id is the compare-and-set token — several
-- replicas may run one consumer, and only the process naming the current position may advance it.
--
-- ── WHY DEAD LETTERS KEEP THE OUTBOX ID ─────────────────────────────────────
-- A dead letter is the evidence an operator replays from, so it has to outlive the outbox row (and
-- the consumer's memory). `outbox_id` is the position to replay from, `event_id` is the envelope's
-- own id, and `topic` says which stream it came from. The unique key makes a retried dead-lettering
-- idempotent instead of writing a second row for the same poison event; the (consumer, created_at)
-- index is what the "last N failures" read uses.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has the DDL but lost the
-- migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "event_consumer_cursors" (
    "consumer" text NOT NULL,
    "stream" text DEFAULT '*' NOT NULL,
    "last_outbox_id" uuid,
    "last_created_at" timestamp with time zone,
    "last_event_id" uuid,
    "delivered_count" bigint DEFAULT 0 NOT NULL,
    "failure_count" bigint DEFAULT 0 NOT NULL,
    "last_error" text,
    "last_failure_at" timestamp with time zone,
    "dead_letter_count" bigint DEFAULT 0 NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "event_consumer_cursors_pkey" PRIMARY KEY ("consumer","stream")
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "event_consumer_dead_letters" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "consumer" text NOT NULL,
    "stream" text DEFAULT '*' NOT NULL,
    "outbox_id" uuid NOT NULL,
    "event_id" uuid,
    "topic" text NOT NULL,
    "error" text NOT NULL,
    "attempts" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "event_consumer_dead_letters_key"
    ON "event_consumer_dead_letters" ("consumer","outbox_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "event_consumer_dead_letters_consumer_created_idx"
    ON "event_consumer_dead_letters" ("consumer","created_at");
