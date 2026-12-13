-- 0092_request_events.sql
-- FEAT-134: the Requests page reads real Traefik access-log events.
--
-- One row per request the ingress answered. The collector parses the ingress
-- container's JSON access log on stdout (never a synthetic event), keeps a
-- rolling 7-day / capped store, and the read side aggregates from these rows.
--
-- ── PRIVACY ───────────────────────────────────────────────────────────────
-- `path` is the pathname only. The query string and fragment are removed before
-- the write because they routinely carry reset tokens, API keys and session
-- material. `client_address` drops the ephemeral source port.
--
-- ── DEDUPE ────────────────────────────────────────────────────────────────
-- Docker log reads can overlap after a restart, so `fingerprint` is a SHA-256 of
-- the parsed request identity and is unique. A replay is `ON CONFLICT DO
-- NOTHING`, never a second row.

CREATE TABLE IF NOT EXISTS "request_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "occurred_at" timestamp with time zone NOT NULL,
    "fingerprint" text NOT NULL,
    "method" text NOT NULL,
    "host" text NOT NULL,
    "path" text NOT NULL,
    "status" integer NOT NULL,
    "status_class" text NOT NULL,
    "duration_ms" integer,
    "bytes" bigint,
    "client_address" text,
    "user_agent" text,
    "router" text,
    "service" text,
    "entry_point" text,
    "request_id" text,
    "received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "request_events_fingerprint_uniq"
    ON "request_events" ("fingerprint");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "request_events_occurred_idx"
    ON "request_events" ("occurred_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "request_events_host_occurred_idx"
    ON "request_events" ("host", "occurred_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "request_events_status_occurred_idx"
    ON "request_events" ("status", "occurred_at");
