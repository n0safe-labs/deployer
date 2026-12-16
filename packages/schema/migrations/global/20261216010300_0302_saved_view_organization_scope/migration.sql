-- 0302_saved_view_organization_scope.sql
-- G07 feature 4: saved views gain an organization scope for the active tenant.
--
-- ── WHY A NULLABLE ORGANIZATION_ID WITH A COHERENCE CHECK ───────────────────
-- A saved view belongs to exactly one owner scope: user (owner_id), project
-- (project_id) or organization (organization_id). Existing rows are user or
-- project views, so organization_id starts NULL and the replaced
-- saved_views_scope_project_check keeps every incoherent combination out:
-- project scope requires project_id and no organization_id; organization
-- scope requires organization_id and no project_id; user scope requires both
-- to be NULL.
--
-- ── WHY A THIRD PARTIAL UNIQUE INDEX ────────────────────────────────────────
-- POST /saved-views upserts by (scope owner, screen, name). Organization views
-- need the same idempotency per tenant, so a partial unique index on
-- (organization_id, screen, name) where scope = 'organization' mirrors the
-- existing user and project indexes, and the screen index serves list reads.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- The column and indexes are created conditionally; constraints are dropped
-- and re-added by name so a restored volume that kept the DDL but lost the
-- migration journal can re-run this safely.

ALTER TABLE "saved_views"
    ADD COLUMN IF NOT EXISTS "organization_id" text;
--> statement-breakpoint

ALTER TABLE "saved_views"
    DROP CONSTRAINT IF EXISTS "saved_views_organization_id_fk";
--> statement-breakpoint

ALTER TABLE "saved_views"
    ADD CONSTRAINT "saved_views_organization_id_fk"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

ALTER TABLE "saved_views"
    DROP CONSTRAINT IF EXISTS "saved_views_scope_check";
--> statement-breakpoint

ALTER TABLE "saved_views"
    ADD CONSTRAINT "saved_views_scope_check"
    CHECK ("scope" IN ('user', 'project', 'organization'));
--> statement-breakpoint

ALTER TABLE "saved_views"
    DROP CONSTRAINT IF EXISTS "saved_views_scope_project_check";
--> statement-breakpoint

ALTER TABLE "saved_views"
    ADD CONSTRAINT "saved_views_scope_project_check"
    CHECK (
        ("scope" = 'project' AND "project_id" IS NOT NULL AND "organization_id" IS NULL)
        OR ("scope" = 'organization' AND "organization_id" IS NOT NULL AND "project_id" IS NULL)
        OR ("scope" = 'user' AND "project_id" IS NULL AND "organization_id" IS NULL)
    );
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "saved_views_organization_screen_name_uidx"
    ON "saved_views" ("organization_id", "screen", "name")
    WHERE "scope" = 'organization';
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "saved_views_organization_screen_idx"
    ON "saved_views" ("organization_id", "screen");
