-- 0178_ai_runtime_control.sql
-- C10: the platform AI kill switch, a single row with a documented factory state.
--
-- ── WHY A STATE ROW AND NOT AN ENV FLAG ────────────────────────────────────
-- `AI_DISABLED=true` is the deployment-level stop for an operator who cannot
-- reach the console. This row is the day-to-day control: an on-call lead turns
-- the assistant off during an incident without editing a deployment or waiting
-- for a restart, and the screen can say WHO turned it off and WHY. Both are hard
-- stops; the row can never re-enable what the environment disabled.
--
-- ── WHY THE SEED IS IDEMPOTENT ────────────────────────────────────────────
-- A missing row means "enabled" (the factory state), so the seed only exists to
-- make the first read a plain select. `ON CONFLICT DO NOTHING` means a restore
-- that already carries an operator's decision keeps it: re-running the migration
-- must never silently turn the assistant back on.

CREATE TABLE IF NOT EXISTS "ai_runtime_control" (
    "id" text PRIMARY KEY DEFAULT 'global' NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "reason" text,
    "updated_by" text,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

INSERT INTO "ai_runtime_control" ("id", "enabled")
VALUES ('global', true)
ON CONFLICT ("id") DO NOTHING;
