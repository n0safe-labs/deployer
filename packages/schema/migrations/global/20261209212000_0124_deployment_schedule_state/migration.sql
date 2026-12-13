-- 0124_deployment_schedule_state.sql
-- FEAT-3 — the release-policy schedule trigger's durable cursor.
--
-- The saved policy lives in `services.provider_config` (releaseMode = 'schedule',
-- releaseSchedule, releaseTimezone, releaseCatchUp). This table holds only the clock's
-- position per service: the last occurrence it acted on and what happened. One row per
-- service, so two replicas cannot both claim the same slot through different rows.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- A restored volume or a manual `db:push` can leave the DDL behind without the journal.
-- The table, the unique index and the FK are all created conditionally, and the unique
-- index (not a table constraint) is what `ON CONFLICT (service_id)` targets.

CREATE TABLE IF NOT EXISTS "deployment_schedule_states" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "service_id" uuid NOT NULL,
    "last_slot" text,
    "last_run_at" timestamp with time zone,
    "last_deployment_id" uuid,
    "last_outcome" text,
    "last_reason" text,
    "next_run_at" timestamp with time zone,
    "row_version" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- One cursor per service; this is also the upsert target.
CREATE UNIQUE INDEX IF NOT EXISTS "deployment_schedule_states_service_id_uniq"
    ON "deployment_schedule_states" ("service_id");

-- The due scan and the diagnostics list both order by the intended wake.
CREATE INDEX IF NOT EXISTS "deployment_schedule_states_next_run_at_idx"
    ON "deployment_schedule_states" ("next_run_at");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'deployment_schedule_states_service_id_services_id_fk'
    ) THEN
        ALTER TABLE "deployment_schedule_states"
            ADD CONSTRAINT "deployment_schedule_states_service_id_services_id_fk"
            FOREIGN KEY ("service_id") REFERENCES "services"("id")
            ON DELETE CASCADE;
    END IF;
END $$;
