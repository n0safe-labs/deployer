-- 0203_onboarding_progress.sql
-- D09: the guided first project's durable progress, one row per
-- (organization, user). See packages/schema/src/global/platform/onboarding-progress.ts.
--
-- ── WHY SOFT REFERENCES ────────────────────────────────────────────────────
-- project_id/service_id/environment_id name project-tier aggregates with no
-- FK: the guide row is evidence of what it created and must survive the
-- hand-deletion of that aggregate; a resume re-checks the id before reuse.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still
-- has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "onboarding_progress" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "user_id" text NOT NULL,
    "status" text DEFAULT 'not_started' NOT NULL,
    "project_id" uuid,
    "service_id" uuid,
    "environment_id" uuid,
    "sample_template_ref" text,
    "steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "last_error" text,
    "completed_at" timestamp with time zone,
    "dismissed_at" timestamp with time zone,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "onboarding_progress_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "onboarding_progress_user_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "user"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "onboarding_progress_status_check"
        CHECK ("status" IN ('not_started', 'in_progress', 'completed', 'dismissed')),
    CONSTRAINT "onboarding_progress_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "onboarding_progress_org_user_uidx"
    ON "onboarding_progress" ("organization_id", "user_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "onboarding_progress_org_idx"
    ON "onboarding_progress" ("organization_id");
