-- 0120_tenant_columns.sql
-- B01 — attach the existing schema to an organization.
--
-- ── WHAT THIS DOES ─────────────────────────────────────────────────────────
-- Adds a NOT NULL `organization_id` to the eight tables that own or reference
-- tenant data, backfills every existing row into the default organization (or
-- from its parent row), then drops the temporary DEFAULT so future inserts must
-- stamp the tenant explicitly. Also adds a lookup index and a RESTRICT foreign
-- key per table, so an organization that still owns rows cannot be deleted.
--
--   projects              → default organization
--   groups                → default organization (project_id is nullable, so it
--                           is NOT a tenant source)
--   services              → projects.organization_id
--   environments          → projects.organization_id
--   deployments           → services.organization_id
--   variable_groups       → default organization (project_id is nullable, so it
--                           is NOT a tenant source)
--   environment_variables → environments.organization_id
--   api_keys              → default organization
--
-- The add is `NOT NULL DEFAULT <default org>` so a large table is filled by the
-- existing-row default in one pass; the explicit UPDATE then corrects the rows
-- whose tenant comes from a parent, and DROP DEFAULT makes the column honest
-- about the application contract. `apikey` is deliberately absent: Better Auth
-- writes that row, so 0121 adds it as a nullable text column and backfills it
-- from `scope_project_id`.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Columns, indexes and constraints are guarded; the default-tenant updates only
-- touch NULL rows (so re-running never overwrites an app write), and the
-- parent-derived updates repair a row whose tenant disagrees with its parent.
--
-- PostgreSQL 15+; no CONCURRENTLY because the migrator wraps the file in one
-- transaction.

ALTER TABLE "projects"
    ADD COLUMN IF NOT EXISTS "organization_id" text
    NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001';

ALTER TABLE "groups"
    ADD COLUMN IF NOT EXISTS "organization_id" text
    NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001';

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "organization_id" text
    NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001';

ALTER TABLE "environments"
    ADD COLUMN IF NOT EXISTS "organization_id" text
    NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001';

ALTER TABLE "deployments"
    ADD COLUMN IF NOT EXISTS "organization_id" text
    NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001';

ALTER TABLE "variable_groups"
    ADD COLUMN IF NOT EXISTS "organization_id" text
    NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001';

ALTER TABLE "environment_variables"
    ADD COLUMN IF NOT EXISTS "organization_id" text
    NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001';

ALTER TABLE "api_keys"
    ADD COLUMN IF NOT EXISTS "organization_id" text
    NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001';

-- ── Backfill ───────────────────────────────────────────────────────────────
-- Rows that belong to the default tenant (the DEFAULT above already filled them,
-- but a restored/partially-applied database may have a nullable column). Groups
-- and variable_groups intentionally do NOT derive from their nullable project.
UPDATE "projects"
SET "organization_id" = '00000000-0000-0000-0000-000000000001'
WHERE "organization_id" IS NULL;

UPDATE "groups"
SET "organization_id" = '00000000-0000-0000-0000-000000000001'
WHERE "organization_id" IS NULL;

UPDATE "variable_groups"
SET "organization_id" = '00000000-0000-0000-0000-000000000001'
WHERE "organization_id" IS NULL;

UPDATE "api_keys"
SET "organization_id" = '00000000-0000-0000-0000-000000000001'
WHERE "organization_id" IS NULL;

-- Parent-derived rows. Parents are fixed before children so every join sees a
-- non-null value.
UPDATE "services" s
SET "organization_id" = p."organization_id"
FROM "projects" p
WHERE s."project_id" = p."id"
  AND s."organization_id" IS DISTINCT FROM p."organization_id";

UPDATE "environments" e
SET "organization_id" = p."organization_id"
FROM "projects" p
WHERE e."project_id" = p."id"
  AND e."organization_id" IS DISTINCT FROM p."organization_id";

UPDATE "deployments" d
SET "organization_id" = s."organization_id"
FROM "services" s
WHERE d."service_id" = s."id"
  AND d."organization_id" IS DISTINCT FROM s."organization_id";

UPDATE "environment_variables" ev
SET "organization_id" = e."organization_id"
FROM "environments" e
WHERE ev."environment_id" = e."id"
  AND ev."organization_id" IS DISTINCT FROM e."organization_id";

-- Enforce the eventual contract and remove the migration-only DEFAULT: a new
-- row must name its tenant, never inherit one silently.
ALTER TABLE "projects" ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "projects" ALTER COLUMN "organization_id" DROP DEFAULT;

ALTER TABLE "groups" ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "groups" ALTER COLUMN "organization_id" DROP DEFAULT;

ALTER TABLE "services" ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "services" ALTER COLUMN "organization_id" DROP DEFAULT;

ALTER TABLE "environments" ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "environments" ALTER COLUMN "organization_id" DROP DEFAULT;

ALTER TABLE "deployments" ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "deployments" ALTER COLUMN "organization_id" DROP DEFAULT;

ALTER TABLE "variable_groups" ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "variable_groups" ALTER COLUMN "organization_id" DROP DEFAULT;

ALTER TABLE "environment_variables" ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "environment_variables" ALTER COLUMN "organization_id" DROP DEFAULT;

ALTER TABLE "api_keys" ALTER COLUMN "organization_id" SET NOT NULL;
ALTER TABLE "api_keys" ALTER COLUMN "organization_id" DROP DEFAULT;

-- ── Lookup indexes ─────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS "projects_organization_id_idx"
    ON "projects" ("organization_id");

CREATE INDEX IF NOT EXISTS "groups_organization_id_idx"
    ON "groups" ("organization_id");

CREATE INDEX IF NOT EXISTS "services_organization_id_idx"
    ON "services" ("organization_id");

CREATE INDEX IF NOT EXISTS "environments_organization_id_idx"
    ON "environments" ("organization_id");

CREATE INDEX IF NOT EXISTS "deployments_organization_id_idx"
    ON "deployments" ("organization_id");

CREATE INDEX IF NOT EXISTS "variable_groups_organization_id_idx"
    ON "variable_groups" ("organization_id");

CREATE INDEX IF NOT EXISTS "environment_variables_organization_id_idx"
    ON "environment_variables" ("organization_id");

CREATE INDEX IF NOT EXISTS "api_keys_organization_id_idx"
    ON "api_keys" ("organization_id");

-- ── Foreign keys ───────────────────────────────────────────────────────────
-- RESTRICT for every table: while rows exist the default organization cannot be
-- deleted. A tenant that should disappear must have its rows moved or removed
-- first.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'projects_organization_id_organization_id_fk'
    ) THEN
        ALTER TABLE "projects"
            ADD CONSTRAINT "projects_organization_id_organization_id_fk"
            FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
            ON DELETE RESTRICT;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'groups_organization_id_organization_id_fk'
    ) THEN
        ALTER TABLE "groups"
            ADD CONSTRAINT "groups_organization_id_organization_id_fk"
            FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
            ON DELETE RESTRICT;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'services_organization_id_organization_id_fk'
    ) THEN
        ALTER TABLE "services"
            ADD CONSTRAINT "services_organization_id_organization_id_fk"
            FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
            ON DELETE RESTRICT;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'environments_organization_id_organization_id_fk'
    ) THEN
        ALTER TABLE "environments"
            ADD CONSTRAINT "environments_organization_id_organization_id_fk"
            FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
            ON DELETE RESTRICT;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'deployments_organization_id_organization_id_fk'
    ) THEN
        ALTER TABLE "deployments"
            ADD CONSTRAINT "deployments_organization_id_organization_id_fk"
            FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
            ON DELETE RESTRICT;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'variable_groups_organization_id_organization_id_fk'
    ) THEN
        ALTER TABLE "variable_groups"
            ADD CONSTRAINT "variable_groups_organization_id_organization_id_fk"
            FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
            ON DELETE RESTRICT;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'environment_variables_organization_id_organization_id_fk'
    ) THEN
        ALTER TABLE "environment_variables"
            ADD CONSTRAINT "environment_variables_organization_id_organization_id_fk"
            FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
            ON DELETE RESTRICT;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'api_keys_organization_id_organization_id_fk'
    ) THEN
        ALTER TABLE "api_keys"
            ADD CONSTRAINT "api_keys_organization_id_organization_id_fk"
            FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
            ON DELETE RESTRICT;
    END IF;
END $$;
