-- 0266_access_review_project_grants.sql
-- F10: project-scoped access reviews can freeze project collaborators and group grants.
--
-- ── WHY THE ITEM KIND CHECK MOVES ───────────────────────────────────────────
-- A project campaign reviews every access fact on the project: authz role grants,
-- the legacy `project_collaborators` rows, and `group_grants` on the project's group
-- subtree. The two new sources need their own item kinds so the snapshot, the
-- reviewer screen and the export can tell which revoke path applies; leaving the
-- old check in place would reject the very rows this feature writes.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- The constraint is dropped and re-added by name (same style as 0225), so a
-- restored volume that kept this DDL but lost the migration journal can re-run it.

ALTER TABLE "access_review_item"
    DROP CONSTRAINT IF EXISTS "access_review_item_grant_kind_check";
--> statement-breakpoint

ALTER TABLE "access_review_item"
    ADD CONSTRAINT "access_review_item_grant_kind_check"
    CHECK ("grant_kind" IN ('organization_member', 'role_grant', 'platform_role', 'project_collaborator', 'group_grant'));
