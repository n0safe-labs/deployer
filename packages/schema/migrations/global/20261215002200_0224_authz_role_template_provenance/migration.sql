-- 0224_authz_role_template_provenance.sql
-- E06: a created role records which template it came from.
-- See packages/schema/src/global/identity/authz.ts (`authzRoles.sourceTemplateSlug`).
--
-- ── PROVENANCE, NOT A POINTER ───────────────────────────────────────────────
-- `source_template_slug` is provenance only. The role's `permissions` column
-- already stores the RESOLVED permission set the editor submitted (the
-- template's permissions as possibly added to or trimmed in the editor), and
-- that stored array stays authoritative: the slug is never re-expanded at
-- read time, so editing or deleting a template later cannot silently change
-- what an existing role grants.
--
-- No foreign key on purpose: a template may exist only as the code fallback
-- (`SYSTEM_ROLES_TABLE` before the template seed has run), in which case
-- there is no `authz_role_templates` row to reference. Null means the role
-- was built by hand and cloned nothing.

ALTER TABLE "authz_roles"
    ADD COLUMN IF NOT EXISTS "source_template_slug" text;
