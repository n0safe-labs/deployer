-- 0314_terminal_and_dev_session_history.sql
-- G10: durable terminal/exec session history and extended dev-session ledger.
--
-- terminal_sessions/terminal_session_events keep the bounded, redacted replay
-- of container shells after a replica restart. session_id is plain text with no
-- FK: the ledger survives session/container removal.
--
-- dev_session_events gains command/exit event types (for command/exit history)
-- while keeping every existing event type valid; the named check is dropped and
-- re-added so a restored volume can re-run this safely.

CREATE TABLE IF NOT EXISTS "terminal_sessions" (
    "session_id" text PRIMARY KEY NOT NULL,
    "container_id" text NOT NULL,
    "node_id" text,
    "shell" text NOT NULL,
    "user" text NOT NULL,
    "working_dir" text NOT NULL,
    "opened_by_user_id" text,
    "opened_at" timestamp with time zone NOT NULL,
    "closed_at" timestamp with time zone,
    "close_reason" text,
    "status" text NOT NULL,
    "latest_sequence" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

ALTER TABLE "terminal_sessions"
    DROP CONSTRAINT IF EXISTS "terminal_sessions_status_check";
--> statement-breakpoint

ALTER TABLE "terminal_sessions"
    ADD CONSTRAINT "terminal_sessions_status_check"
    CHECK ("status" IN ('open', 'closed'));
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "terminal_sessions_container_opened_idx"
    ON "terminal_sessions" ("container_id", "opened_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "terminal_session_events" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "session_id" text NOT NULL,
    "sequence" integer NOT NULL,
    "occurred_at" timestamp with time zone NOT NULL,
    "type" text NOT NULL,
    "data" text NOT NULL,
    "truncated" boolean DEFAULT false NOT NULL,
    "exit_code" integer,
    "redacted" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

ALTER TABLE "terminal_session_events"
    DROP CONSTRAINT IF EXISTS "terminal_session_events_type_check";
--> statement-breakpoint

ALTER TABLE "terminal_session_events"
    ADD CONSTRAINT "terminal_session_events_type_check"
    CHECK ("type" IN ('output', 'status', 'error', 'input', 'exit'));
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "terminal_session_events_session_sequence_uq"
    ON "terminal_session_events" ("session_id", "sequence");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "terminal_session_events_session_id_idx"
    ON "terminal_session_events" ("session_id");
--> statement-breakpoint

ALTER TABLE "dev_session_events"
    DROP CONSTRAINT IF EXISTS "dev_session_events_event_type_check";
--> statement-breakpoint

ALTER TABLE "dev_session_events"
    ADD CONSTRAINT "dev_session_events_event_type_check"
    CHECK ("event_type" IN (
        'requested',
        'provisioning_started',
        'running',
        'heartbeat',
        'stopping',
        'stopped',
        'expired',
        'reaped',
        'token_issued',
        'token_revoked',
        'capability_checked',
        'failed',
        'command',
        'exit'
    ));
