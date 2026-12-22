-- 0351_service_drafts.sql
-- H07: server-persisted service drafts. Existing rows are active/revision 1 via defaults.
ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "state" text DEFAULT 'active' NOT NULL;
--> statement-breakpoint

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "revision" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "setup" jsonb;
--> statement-breakpoint

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "created_by" text;
--> statement-breakpoint

ALTER TABLE "services"
    DROP CONSTRAINT IF EXISTS "services_state_check";
--> statement-breakpoint

ALTER TABLE "services"
    ADD CONSTRAINT "services_state_check" CHECK ("state" IN ('active', 'draft'));
--> statement-breakpoint

ALTER TABLE "services"
    DROP CONSTRAINT IF EXISTS "services_revision_check";
--> statement-breakpoint

ALTER TABLE "services"
    ADD CONSTRAINT "services_revision_check" CHECK ("revision" >= 1);
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'services_created_by_fkey'
          AND conrelid = 'services'::regclass
    ) THEN
        ALTER TABLE "services"
            ADD CONSTRAINT "services_created_by_fkey"
            FOREIGN KEY ("created_by") REFERENCES "user"("id")
            ON DELETE SET NULL ON UPDATE NO ACTION;
    END IF;
END $$;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "services_org_project_state_idx"
    ON "services" ("organization_id", "project_id", "state");
