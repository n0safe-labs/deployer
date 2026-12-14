-- 0188_dev_sessions.sql
-- D04 (S081-S091): the development-session row — one short-lived, token-bound
-- workload per service/environment, with a heartbeat lease and a TTL.
--
-- ── HASH ONLY, NEVER PLAINTEXT ─────────────────────────────────────────────
-- `token_hash` is the only token material persisted. The plaintext token is
-- shown exactly once, on the start response; `token_id` is its public,
-- non-secret identifier and is unique so a presented token resolves to at
-- most one row.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally (0178 style), so a restored volume
-- that still has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "dev_sessions" (
    "id" text PRIMARY KEY NOT NULL,
    "service_id" text NOT NULL,
    "project_id" text,
    "environment" text DEFAULT 'development' NOT NULL,
    "environment_suffix" text NOT NULL,
    "image_tag" text NOT NULL,
    "workload_ref" text,
    "state" text NOT NULL,
    "subject_user_id" text NOT NULL,
    "token_id" text NOT NULL,
    "token_hash" text NOT NULL,
    "token_expires_at" timestamp with time zone NOT NULL,
    "token_revoked_at" timestamp with time zone,
    "started_at" timestamp with time zone,
    "last_heartbeat_at" timestamp with time zone,
    "expires_at" timestamp with time zone NOT NULL,
    "stopped_at" timestamp with time zone,
    "stop_reason" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "dev_sessions_environment_check"
        CHECK ("environment" = 'development'),
    CONSTRAINT "dev_sessions_state_check"
        CHECK ("state" IN ('requested', 'provisioning', 'running', 'degraded', 'stopping', 'stopped', 'expired', 'failed'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "dev_sessions_token_id_uq"
    ON "dev_sessions" ("token_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dev_sessions_service_state_idx"
    ON "dev_sessions" ("service_id", "state");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "dev_sessions_expires_at_idx"
    ON "dev_sessions" ("expires_at");
