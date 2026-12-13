-- 0121_tenant_constraints.sql
-- B01 — enforce, propagate and finish the tenant backfill.
--
-- ── WHAT THIS DOES ─────────────────────────────────────────────────────────
--  1. Backfills membership for every existing platform user into the default
--     organization: superAdmin → owner, admin → admin, everyone else → member.
--  2. Adds the nullable `apikey.organization_id` (Better Auth writes that row,
--     so it cannot be NOT NULL) and derives it from the key's project.
--  3. Installs BEFORE INSERT/UPDATE triggers that stamp the tenant from the
--     parent row for services, environments, deployments and
--     environment_variables. A writer that sets a DIFFERENT tenant is refused
--     with an exception, so a row can never be moved across organizations by
--     changing only its parent FK.
--  4. Re-asserts NOT NULL on the eight tenant tables (0120 already did this;
--     the guarded pass repairs a restored volume where the column came back
--     nullable).
--
-- ── WHY NO TRIGGER ON projects / groups / variable_groups / api_keys ────────
-- projects and api_keys have no parent to derive from; their writers stamp the
-- organization explicitly. groups and variable_groups have a nullable
-- `project_id`, so deriving would either reject legitimate platform rows or
-- invent a tenant, and 0120 backfilled them to the default organization.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- The membership insert is `WHERE NOT EXISTS`, the apikey column/index/FK are
-- guarded, the functions use CREATE OR REPLACE, triggers are dropped before
-- creation, and the NOT NULL pass reads information_schema first.

-- Every existing platform user joins the default tenant. The WHERE NOT EXISTS
-- (rather than relying on ON CONFLICT) keeps an operator-authored membership
-- untouched, including one with a different role.
INSERT INTO "organization_member" (
    "id", "organization_id", "user_id", "role", "invited_by",
    "joined_at", "created_at", "updated_at"
)
SELECT
    gen_random_uuid()::text,
    '00000000-0000-0000-0000-000000000001',
    u."id",
    CASE
        WHEN u."role" = 'superAdmin' THEN 'owner'
        WHEN u."role" = 'admin' THEN 'admin'
        ELSE 'member'
    END,
    NULL,
    now(),
    now(),
    now()
FROM "user" u
WHERE NOT EXISTS (
    SELECT 1
    FROM "organization_member" m
    WHERE m."organization_id" = '00000000-0000-0000-0000-000000000001'
      AND m."user_id" = u."id"
);

-- Better Auth owns `apikey`, so the tenant column is nullable and only
-- project-scoped keys can derive it. A platform-scoped key keeps NULL.
ALTER TABLE "apikey"
    ADD COLUMN IF NOT EXISTS "organization_id" text;

UPDATE "apikey" k
SET "organization_id" = p."organization_id"
FROM "projects" p
WHERE k."scope_project_id" = p."id"::text
  AND k."organization_id" IS DISTINCT FROM p."organization_id";

CREATE INDEX IF NOT EXISTS "apikey_organization_id_idx"
    ON "apikey" ("organization_id");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'apikey_organization_id_organization_id_fk'
    ) THEN
        ALTER TABLE "apikey"
            ADD CONSTRAINT "apikey_organization_id_organization_id_fk"
            FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
            ON DELETE RESTRICT;
    END IF;
END $$;

-- ── Propagation triggers ───────────────────────────────────────────────────
-- Each function copies `organization_id` from the row's parent. When the writer
-- supplied a value, it must match the parent; otherwise the exception refuses a
-- cross-tenant move instead of silently re-homing the row.

CREATE OR REPLACE FUNCTION stamp_service_organization_id()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    parent_organization_id text;
BEGIN
    SELECT p."organization_id" INTO parent_organization_id
    FROM "projects" p
    WHERE p."id" = NEW."project_id";

    IF parent_organization_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW."organization_id" IS NOT NULL
       AND NEW."organization_id" <> parent_organization_id THEN
        RAISE EXCEPTION
            'cross-tenant move refused: services.organization_id % does not match projects.organization_id % for project %',
            NEW."organization_id", parent_organization_id, NEW."project_id";
    END IF;

    NEW."organization_id" := parent_organization_id;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS services_organization_id_trigger ON "services";

CREATE TRIGGER services_organization_id_trigger
BEFORE INSERT OR UPDATE ON "services"
FOR EACH ROW EXECUTE FUNCTION stamp_service_organization_id();

CREATE OR REPLACE FUNCTION stamp_environment_organization_id()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    parent_organization_id text;
BEGIN
    SELECT p."organization_id" INTO parent_organization_id
    FROM "projects" p
    WHERE p."id" = NEW."project_id";

    IF parent_organization_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW."organization_id" IS NOT NULL
       AND NEW."organization_id" <> parent_organization_id THEN
        RAISE EXCEPTION
            'cross-tenant move refused: environments.organization_id % does not match projects.organization_id % for project %',
            NEW."organization_id", parent_organization_id, NEW."project_id";
    END IF;

    NEW."organization_id" := parent_organization_id;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS environments_organization_id_trigger ON "environments";

CREATE TRIGGER environments_organization_id_trigger
BEFORE INSERT OR UPDATE ON "environments"
FOR EACH ROW EXECUTE FUNCTION stamp_environment_organization_id();

CREATE OR REPLACE FUNCTION stamp_deployment_organization_id()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    parent_organization_id text;
BEGIN
    SELECT s."organization_id" INTO parent_organization_id
    FROM "services" s
    WHERE s."id" = NEW."service_id";

    IF parent_organization_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW."organization_id" IS NOT NULL
       AND NEW."organization_id" <> parent_organization_id THEN
        RAISE EXCEPTION
            'cross-tenant move refused: deployments.organization_id % does not match services.organization_id % for service %',
            NEW."organization_id", parent_organization_id, NEW."service_id";
    END IF;

    NEW."organization_id" := parent_organization_id;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deployments_organization_id_trigger ON "deployments";

CREATE TRIGGER deployments_organization_id_trigger
BEFORE INSERT OR UPDATE ON "deployments"
FOR EACH ROW EXECUTE FUNCTION stamp_deployment_organization_id();

CREATE OR REPLACE FUNCTION stamp_environment_variable_organization_id()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    parent_organization_id text;
BEGIN
    SELECT e."organization_id" INTO parent_organization_id
    FROM "environments" e
    WHERE e."id" = NEW."environment_id";

    IF parent_organization_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW."organization_id" IS NOT NULL
       AND NEW."organization_id" <> parent_organization_id THEN
        RAISE EXCEPTION
            'cross-tenant move refused: environment_variables.organization_id % does not match environments.organization_id % for environment %',
            NEW."organization_id", parent_organization_id, NEW."environment_id";
    END IF;

    NEW."organization_id" := parent_organization_id;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS environment_variables_organization_id_trigger
    ON "environment_variables";

CREATE TRIGGER environment_variables_organization_id_trigger
BEFORE INSERT OR UPDATE ON "environment_variables"
FOR EACH ROW EXECUTE FUNCTION stamp_environment_variable_organization_id();

-- ── NOT NULL enforcement ───────────────────────────────────────────────────
-- 0120 set the eight columns NOT NULL after its backfill; this guarded pass
-- repairs a restored volume where the column reappeared nullable. apikey stays
-- nullable by design (Better Auth writes it).
DO $$
DECLARE
    target_table text;
BEGIN
    FOREACH target_table IN ARRAY ARRAY[
        'projects',
        'groups',
        'services',
        'environments',
        'deployments',
        'variable_groups',
        'environment_variables',
        'api_keys'
    ] LOOP
        IF EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = current_schema()
              AND table_name = target_table
              AND column_name = 'organization_id'
              AND is_nullable = 'YES'
        ) THEN
            EXECUTE format(
                'ALTER TABLE %I ALTER COLUMN "organization_id" SET NOT NULL',
                target_table
            );
        END IF;
    END LOOP;
END $$;
