-- 0159_platform_backup_runs.sql
-- C04: the control plane's ledger of backup attempts.
--
-- ── WHY A LEDGER SEPARATE FROM THE RUNTIME'S ARCHIVE LIST ───────────────────
-- The runtime list answers "which archives exist"; this table answers "what did
-- the control plane try, when, and what happened" — including a scheduled tick
-- that was refused before any archive was produced. Without the second fact a
-- failed schedule would be indistinguishable from an idle one.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has
-- the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "platform_backup_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "schedule_id" text NOT NULL DEFAULT 'default',
    "trigger" text NOT NULL,
    "status" text NOT NULL,
    "backup_id" uuid,
    "size_bytes" bigint,
    "sha256" text,
    "drill_status" text NOT NULL DEFAULT 'not-requested',
    "drill_message" text,
    "pruned" integer NOT NULL DEFAULT 0,
    "error" text,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    CONSTRAINT "platform_backup_runs_trigger_check"
        CHECK ("trigger" IN ('scheduled', 'manual')),
    CONSTRAINT "platform_backup_runs_status_check"
        CHECK ("status" IN ('running', 'completed', 'failed')),
    CONSTRAINT "platform_backup_runs_drill_status_check"
        CHECK ("drill_status" IN ('not-requested', 'passed', 'failed'))
);

CREATE INDEX IF NOT EXISTS "platform_backup_runs_started_idx"
    ON "platform_backup_runs" ("started_at" DESC, "id" DESC);

CREATE INDEX IF NOT EXISTS "platform_backup_runs_backup_idx"
    ON "platform_backup_runs" ("backup_id");
