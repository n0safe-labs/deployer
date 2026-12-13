-- 0204_health_sweep_runs.sql
-- D09: post-setup health sweep runs. See
-- packages/schema/src/global/platform/health-sweep.ts.
--
-- ── WHY ONE ROW PER RUN ────────────────────────────────────────────────────
-- A sweep is evidence about a moment. Persisting each run lets the
-- onboarding state show the latest run without re-probing on every load,
-- and keeps the fix that was offered next to the verdict it answered.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still
-- has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "health_sweep_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "initiated_by" text,
    "overall" text NOT NULL,
    "items" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "started_at" timestamp with time zone NOT NULL,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "health_sweep_runs_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "health_sweep_runs_initiated_by_fk"
        FOREIGN KEY ("initiated_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "health_sweep_runs_overall_check"
        CHECK ("overall" IN ('pass', 'fail', 'unknown'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "health_sweep_runs_org_created_idx"
    ON "health_sweep_runs" ("organization_id", "created_at" DESC);
