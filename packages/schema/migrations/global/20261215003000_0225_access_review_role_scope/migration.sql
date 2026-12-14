-- 0225_access_review_role_scope.sql
-- E06: an access review can be scoped to one role, not only to an organization or a project.
--
-- ── WHY `role_id`/`role_name` BOTH ──────────────────────────────────────────
-- `role_id` is the join key the snapshot reads assignments by; `role_name` is copied at
-- create time (identity's role slug) so the campaign screen and the export still say which
-- role was reviewed after the catalogue row is edited or deleted. The scope check keeps
-- exactly one of `project_id`/`role_id` set, matching the scope that names it.
--
-- ── WHY THE ITEM KIND CHECK MOVES TOO ───────────────────────────────────────
-- A role campaign over a system role also freezes one `platform_role` item per account
-- whose platform role it is. Those holders have no grant row to revoke, so the item kind
-- has to be storable before the BFF can snapshot them; leaving the old check in place
-- would reject the very rows this scope exists to review.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Columns and the index are created conditionally, and both campaign checks are dropped
-- and re-added by name, so a restored volume that still has this DDL but lost the
-- migration journal can re-run this safely.

ALTER TABLE "access_review_campaign"
    ADD COLUMN IF NOT EXISTS "role_id" text;
--> statement-breakpoint

ALTER TABLE "access_review_campaign"
    ADD COLUMN IF NOT EXISTS "role_name" text;
--> statement-breakpoint

ALTER TABLE "access_review_campaign"
    DROP CONSTRAINT IF EXISTS "access_review_campaign_scope_check";
--> statement-breakpoint

ALTER TABLE "access_review_campaign"
    ADD CONSTRAINT "access_review_campaign_scope_check"
    CHECK ("scope" IN ('organization', 'project', 'role'));
--> statement-breakpoint

ALTER TABLE "access_review_campaign"
    DROP CONSTRAINT IF EXISTS "access_review_campaign_scope_project_check";
--> statement-breakpoint

ALTER TABLE "access_review_campaign"
    ADD CONSTRAINT "access_review_campaign_scope_project_check"
    CHECK (
        ("scope" = 'organization' AND "project_id" IS NULL AND "role_id" IS NULL)
        OR ("scope" = 'project' AND "project_id" IS NOT NULL AND "role_id" IS NULL)
        OR ("scope" = 'role' AND "role_id" IS NOT NULL AND "project_id" IS NULL)
    );
--> statement-breakpoint

ALTER TABLE "access_review_item"
    DROP CONSTRAINT IF EXISTS "access_review_item_grant_kind_check";
--> statement-breakpoint

ALTER TABLE "access_review_item"
    ADD CONSTRAINT "access_review_item_grant_kind_check"
    CHECK ("grant_kind" IN ('organization_member', 'role_grant', 'platform_role'));
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "access_review_campaign_role_idx"
    ON "access_review_campaign" ("role_id");
