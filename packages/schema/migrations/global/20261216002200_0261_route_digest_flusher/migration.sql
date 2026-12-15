-- 0261_route_digest_flusher.sql
-- F08: route digest background flusher — claim leases and worker heartbeat.
-- See packages/schema/src/global/platform/notification-route.ts
-- (`notificationRouteDigests` claim columns and
-- `notificationRouteDigestWorkerState`).
--
-- ── WHY DURABLE CLAIMS ──────────────────────────────────────────────────────
-- The route digest worker runs once per tick (and the settings screen can still
-- flush manually). Each digest row carries a short claim lease so two replicas
-- or a manual flush and a tick cannot send the same row concurrently. The claim
-- query uses `FOR UPDATE SKIP LOCKED` over retryable, due, unclaimed-or-expired
-- rows; an expired claim makes a crashed worker's rows visible again without an
-- operator action. The deterministic `delivery_event_id` ledger key is kept:
-- retries reuse it so already-delivered channels are skipped by the ledger.
--
-- ── WHY A HEARTBEAT SINGLETON ───────────────────────────────────────────────
-- `notification_route_digest_worker_state` is a single row (id = 'default').
-- `last_finished_at` records the last completed tick whatever its outcome;
-- `last_success_at` is only written by a tick that finished without a storage or
-- claim error and is the sole freshness proof. A stale heartbeat lease means no
-- tick is currently running — never success. Counts snapshot the last
-- successful tick so a failed tick does not overwrite them with zeroes. The
-- singleton row is inserted here so a fresh database never has to distinguish
-- "never ran" from "missing row".
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Columns are added conditionally, tables/indexes use `IF NOT EXISTS`, and the
-- singleton insert is conflict-safe, matching the 0165/F01/F05 migration style
-- so a restored volume that kept the DDL can re-run this safely.

ALTER TABLE "notification_route_digests"
    ADD COLUMN IF NOT EXISTS "claim_owner" text;
--> statement-breakpoint

ALTER TABLE "notification_route_digests"
    ADD COLUMN IF NOT EXISTS "claim_expires_at" timestamp with time zone;
--> statement-breakpoint

-- The due-claim query scans retryable due rows and filters on claim expiry.
CREATE INDEX IF NOT EXISTS "notification_route_digests_status_due_claim_idx"
    ON "notification_route_digests" ("status", "due_at", "claim_expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "notification_route_digest_worker_state" (
    "id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
    "last_started_at" timestamp with time zone,
    "last_finished_at" timestamp with time zone,
    "last_success_at" timestamp with time zone,
    "last_error" text,
    "claimed" integer DEFAULT 0 NOT NULL,
    "flushed" integer DEFAULT 0 NOT NULL,
    "failed" integer DEFAULT 0 NOT NULL,
    "not_configured" integer DEFAULT 0 NOT NULL,
    "suppressed" integer DEFAULT 0 NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "notification_route_digest_worker_state_singleton_check"
        CHECK ("id" = 'default')
);
--> statement-breakpoint

INSERT INTO "notification_route_digest_worker_state" ("id") VALUES ('default')
    ON CONFLICT ("id") DO NOTHING;
