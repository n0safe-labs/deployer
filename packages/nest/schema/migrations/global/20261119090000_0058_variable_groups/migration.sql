-- PROJ-026: shared variable groups (env groups) attachable to services and
-- environments. Additive.
--
-- A group's values are stored per row in `variable_group_variables.value`, an
-- `encryptedText` column (same codec as `environment_variables.value`): the
-- secret material never depends on `is_secret` being set correctly.
--
-- Deletion safety: both child tables cascade from `variable_groups`, so a group
-- delete can never leave a dangling attachment; the service refuses the delete
-- while attachments exist unless the caller explicitly asks to detach them.

CREATE TABLE IF NOT EXISTS "variable_groups" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "project_id" uuid,
    "name" text NOT NULL,
    "description" text,
    "created_by" text,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "updated_at" timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'variable_groups_project_id_projects_id_fk'
    ) THEN
        ALTER TABLE "variable_groups"
            ADD CONSTRAINT "variable_groups_project_id_projects_id_fk"
            FOREIGN KEY ("project_id") REFERENCES "projects"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'variable_groups_created_by_user_id_fk'
    ) THEN
        ALTER TABLE "variable_groups"
            ADD CONSTRAINT "variable_groups_created_by_user_id_fk"
            FOREIGN KEY ("created_by") REFERENCES "public"."user"("id")
            ON DELETE SET NULL ON UPDATE NO ACTION;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS "variable_groups_project_id_idx"
    ON "variable_groups" USING btree ("project_id");

CREATE TABLE IF NOT EXISTS "variable_group_variables" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "group_id" uuid NOT NULL,
    "key" text NOT NULL,
    "value" text NOT NULL,
    "is_secret" boolean NOT NULL DEFAULT false,
    "description" text,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "updated_at" timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'variable_group_variables_group_id_variable_groups_id_fk'
    ) THEN
        ALTER TABLE "variable_group_variables"
            ADD CONSTRAINT "variable_group_variables_group_id_variable_groups_id_fk"
            FOREIGN KEY ("group_id") REFERENCES "variable_groups"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "variable_group_variables_group_key_idx"
    ON "variable_group_variables" USING btree ("group_id", "key");

CREATE TABLE IF NOT EXISTS "variable_group_attachments" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "group_id" uuid NOT NULL,
    "service_id" uuid,
    "environment_id" uuid,
    "priority" integer NOT NULL DEFAULT 0,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "variable_group_attachments_one_target"
        CHECK (num_nonnulls("service_id", "environment_id") = 1)
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'variable_group_attachments_group_id_variable_groups_id_fk'
    ) THEN
        ALTER TABLE "variable_group_attachments"
            ADD CONSTRAINT "variable_group_attachments_group_id_variable_groups_id_fk"
            FOREIGN KEY ("group_id") REFERENCES "variable_groups"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'variable_group_attachments_service_id_services_id_fk'
    ) THEN
        ALTER TABLE "variable_group_attachments"
            ADD CONSTRAINT "variable_group_attachments_service_id_services_id_fk"
            FOREIGN KEY ("service_id") REFERENCES "services"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'variable_group_attachments_environment_id_environments_id_fk'
    ) THEN
        ALTER TABLE "variable_group_attachments"
            ADD CONSTRAINT "variable_group_attachments_environment_id_environments_id_fk"
            FOREIGN KEY ("environment_id") REFERENCES "environments"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "variable_group_attachments_service_idx"
    ON "variable_group_attachments" USING btree ("group_id", "service_id")
    WHERE "service_id" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "variable_group_attachments_environment_idx"
    ON "variable_group_attachments" USING btree ("group_id", "environment_id")
    WHERE "environment_id" IS NOT NULL;
