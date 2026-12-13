-- 0160_upgrade_runs.sql
-- C04: the control plane's durable mirror of upgrade runs.
--
-- ── WHY THIS EXISTS BESIDE THE ORCHESTRATOR JOURNAL ────────────────────────
-- The orchestrator keeps one SQLite row per plan and overwrites its status as
-- the run advances; it is the executor's memory, not history. This table is the
-- control plane's record: the preflight that allowed a plan, the observed step
-- states, and the terminal state the orchestrator reported. A failed run keeps
-- its row, so the console can show what happened instead of an idle node.
--
-- ── WHAT IT DOES NOT DECIDE ─────────────────────────────────────────────────
-- `status` is copied from the orchestrator's answer. The table never turns a
-- failure into `succeeded`, and `succeeded` is only written when the executor
-- reported it.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has
-- the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "upgrade_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "plan_id" text NOT NULL,
    "operation_id" text,
    "status" text NOT NULL,
    "channel" text,
    "current_version" text,
    "target_version" text NOT NULL,
    "image_source" text,
    "preflight" jsonb NOT NULL,
    "steps" jsonb NOT NULL,
    "backup_id" uuid,
    "backup_verified_at" timestamp with time zone,
    "attempts" integer NOT NULL DEFAULT 1,
    "detail" text,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "upgrade_runs_plan_id_unique" UNIQUE ("plan_id"),
    CONSTRAINT "upgrade_runs_operation_id_unique" UNIQUE ("operation_id"),
    CONSTRAINT "upgrade_runs_status_check"
        CHECK ("status" IN ('planned','backup_verified','orchestrator_replaced','tier_rolling','agent_rolling','succeeded','rolled_back','failed')),
    CONSTRAINT "upgrade_runs_channel_check"
        CHECK ("channel" IS NULL OR "channel" IN ('stable', 'canary')),
    CONSTRAINT "upgrade_runs_image_source_check"
        CHECK ("image_source" IS NULL OR "image_source" IN ('registry', 'local-build'))
);

CREATE INDEX IF NOT EXISTS "upgrade_runs_status_updated_idx"
    ON "upgrade_runs" ("status", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "upgrade_runs_target_idx"
    ON "upgrade_runs" ("target_version", "created_at" DESC);
