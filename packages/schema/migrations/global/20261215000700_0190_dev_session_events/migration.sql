-- 0190_dev_session_events.sql
-- D04 (S081-S091): the append-only ledger of dev-session lifecycle events.
--
-- ── WHY PLAIN TEXT, NO FOREIGN KEY ─────────────────────────────────────────
-- `session_id` is plain text plus an index, following the D04 shared spec:
-- the ledger is an audit trail and must survive session reaping/retention.
-- A foreign key with cascade would delete the evidence with the row it
-- describes; `ON DELETE SET NULL` would falsify it. Refusals are ledger rows
-- (`capability_checked`, `failed`, `token_revoked`), never omissions.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally (0178 style), so a restored volume
-- that still has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "dev_session_events" (
    "id" text PRIMARY KEY NOT NULL,
    "session_id" text NOT NULL,
    "service_id" text NOT NULL,
    "event_type" text NOT NULL,
    "actor_user_id" text,
    "reason" text,
    "metadata" jsonb,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "dev_session_events_event_type_check"
        CHECK ("event_type" IN ('requested', 'provisioning_started', 'running', 'heartbeat', 'stopping', 'stopped', 'expired', 'reaped', 'token_issued', 'token_revoked', 'capability_checked', 'failed'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dev_session_events_session_id_idx"
    ON "dev_session_events" ("session_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dev_session_events_created_at_idx"
    ON "dev_session_events" ("created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dev_session_events_service_id_idx"
    ON "dev_session_events" ("service_id");
