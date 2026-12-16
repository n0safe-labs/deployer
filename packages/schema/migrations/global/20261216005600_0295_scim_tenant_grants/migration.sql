-- 0295_scim_tenant_grants.sql
-- G06 feature 3: SCIM 2.0 tenant scope for tokens, user mappings and groups.
--
-- ── WHY A NULLABLE ORGANIZATION_ID ──────────────────────────────────────────
-- Existing SCIM tokens and mappings are platform-scoped. They start NULL and
-- keep seeing/mutating only the NULL-scoped rows; an organization-scoped token
-- sees only rows carrying its organization_id. The nullable FK cascades when
-- the organization is deleted so an orphaned token or group can never outlive
-- its tenant.
--
-- ── WHY EXTERNAL_ID UNIQUENESS BECOMES PARTIAL ──────────────────────────────
-- Migration 0103 made `external_id` globally unique. That stops two tenants
-- from reusing the same IdP id (e.g. Okta user ids) and is too strict once a
-- token belongs to one organization. Replace the global unique indexes with
-- one unique index per (organization_id, external_id) for tenant rows plus a
-- legacy global unique index over NULL-scoped rows. Partial indexes ignore
-- NULL external_id, preserving SCIM's "externalId may be omitted" contract.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Columns use IF NOT EXISTS, constraints are dropped and re-added by name,
-- and indexes are dropped/created conditionally, so a restored volume that
-- kept the DDL but lost the migration journal can re-run this safely.

ALTER TABLE "scim_tokens"
    ADD COLUMN IF NOT EXISTS "organization_id" text;
--> statement-breakpoint
ALTER TABLE "scim_tokens"
    DROP CONSTRAINT IF EXISTS "scim_tokens_organization_id_fkey";
--> statement-breakpoint
ALTER TABLE "scim_tokens"
    ADD CONSTRAINT "scim_tokens_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scim_tokens_organization_id_idx"
    ON "scim_tokens" ("organization_id");
--> statement-breakpoint

ALTER TABLE "scim_users"
    ADD COLUMN IF NOT EXISTS "organization_id" text;
--> statement-breakpoint
ALTER TABLE "scim_users"
    DROP CONSTRAINT IF EXISTS "scim_users_organization_id_fkey";
--> statement-breakpoint
ALTER TABLE "scim_users"
    ADD CONSTRAINT "scim_users_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint
DROP INDEX IF EXISTS "scim_users_external_id_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "scim_users_org_external_id_uidx"
    ON "scim_users" ("organization_id", "external_id")
    WHERE "organization_id" IS NOT NULL AND "external_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "scim_users_legacy_external_id_uidx"
    ON "scim_users" ("external_id")
    WHERE "organization_id" IS NULL AND "external_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scim_users_organization_id_idx"
    ON "scim_users" ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scim_users_org_user_name_idx"
    ON "scim_users" ("organization_id", "user_name");
--> statement-breakpoint

ALTER TABLE "scim_groups"
    ADD COLUMN IF NOT EXISTS "organization_id" text;
--> statement-breakpoint
ALTER TABLE "scim_groups"
    DROP CONSTRAINT IF EXISTS "scim_groups_organization_id_fkey";
--> statement-breakpoint
ALTER TABLE "scim_groups"
    ADD CONSTRAINT "scim_groups_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint
DROP INDEX IF EXISTS "scim_groups_external_id_idx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "scim_groups_org_external_id_uidx"
    ON "scim_groups" ("organization_id", "external_id")
    WHERE "organization_id" IS NOT NULL AND "external_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "scim_groups_legacy_external_id_uidx"
    ON "scim_groups" ("external_id")
    WHERE "organization_id" IS NULL AND "external_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scim_groups_organization_id_idx"
    ON "scim_groups" ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scim_groups_org_display_name_idx"
    ON "scim_groups" ("organization_id", "display_name");
