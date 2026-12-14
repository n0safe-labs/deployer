-- 0215_environment_pause_state.sql
-- E03: environment pause/resume state (migration 0215, slot 0215).
--
-- ── WHY `is_active` STAYS THE AUTHORITY ─────────────────────────────────────
-- Every deploy gate in the platform already reads `environments.is_active`
-- (the trigger policy, the declarative write gate, the deployment resolver):
-- pausing an environment is `is_active = false`, exactly as the legacy
-- toggle always wrote it. This migration adds only the stamp that makes a
-- pause explicable and reversible: when it happened (`paused_at`), who did
-- it (`paused_by`), and the status the environment carried before the pause
-- (`paused_status`, the same `environment_status` enum as `status`), so
-- resume can restore that status instead of inventing one.
--
-- ── THE CHECK, AND WHY IT IS ONLY ONE DIRECTION ─────────────────────────────
-- `is_active OR paused_at IS NOT NULL` would be the symmetric invariant, but
-- it is NOT safe on existing data: environments paused through the legacy
-- toggle have `is_active = false` and (until this migration) no `paused_at`
-- column at all, so the check would fail to add against live rows. The safe
-- direction is added instead: an ACTIVE environment carries no pause stamp
-- (`paused_at IS NULL` whenever `is_active`). Legacy inactive rows satisfy
-- it trivially, and the new pause/resume writer maintains it in both
-- directions (resume clears the stamp in the same write that reactivates).
--
-- ── IDEMPOTENCY ──────────────────────────────────────────────────────────────
-- Columns use IF NOT EXISTS, the FK and the CHECK are added only when the
-- named constraint is absent, so a restored volume that kept the DDL but
-- lost the journal can re-run this safely (0156/0192 style).

ALTER TABLE "environments"
    ADD COLUMN IF NOT EXISTS "paused_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "environments"
    ADD COLUMN IF NOT EXISTS "paused_by" text;
--> statement-breakpoint
ALTER TABLE "environments"
    ADD COLUMN IF NOT EXISTS "paused_status" "environment_status";
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'environments_paused_by_user_id_fk'
    ) THEN
        ALTER TABLE "environments"
            ADD CONSTRAINT "environments_paused_by_user_id_fk"
            FOREIGN KEY ("paused_by") REFERENCES "user"("id")
            ON DELETE SET NULL;
    END IF;
END $$;
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'environments_active_paused_at_check'
    ) THEN
        ALTER TABLE "environments"
            ADD CONSTRAINT "environments_active_paused_at_check"
            CHECK (NOT "is_active" OR "paused_at" IS NULL);
    END IF;
END $$;
