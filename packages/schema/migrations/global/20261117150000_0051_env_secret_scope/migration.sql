-- PROJ-008 + PROJ-021: project scope for variable templates, secret-key list
-- for the service environment store.
--
-- ── WHAT ──────────────────────────────────────────────────────────────────
-- 1. `variable_templates.project_id` (nullable): NULL is a platform-curated
--    template readable by every project; a non-NULL value is that project's own
--    template and only that project may read, update or delete it. Existing rows
--    are left NULL on purpose — they were global before this change and there is
--    no evidence to attribute one to a project; forcing an owner would hide
--    templates that projects use today.
-- 2. `services.secret_environment_variables`: key NAMES (never values) whose
--    values are masked on read and write-only on update (PROJ-021).
--
-- ── WHY NO JSONB REWRITE HERE ─────────────────────────────────────────────
-- `services.environment_variables`, `preview_environments.environment_variables`
-- and `deployment_rules.environment_variables` became `encryptedJson` columns.
-- Like `0040_encrypt_environment_variable_values`, the physical type does not
-- change (jsonb either way), so DDL alone would leave every existing row in
-- plaintext. The ciphertext needs the application key, which the migration
-- runner does not have (and must not be handed, see 0040):
--
--   bun --bun apps/api/bff/src/cli.ts reseal-secrets --apply --seal-plaintext
--
-- That sweep finds these columns by probing the schema and seals their JSON
-- documents in place. The guard below makes the pending state visible.

ALTER TABLE "variable_templates" ADD COLUMN IF NOT EXISTS "project_id" uuid;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'variable_templates_project_id_projects_id_fk'
    ) THEN
        ALTER TABLE "variable_templates"
            ADD CONSTRAINT "variable_templates_project_id_projects_id_fk"
            FOREIGN KEY ("project_id") REFERENCES "projects"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS "variable_templates_project_id_idx"
    ON "variable_templates" USING btree ("project_id");

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "secret_environment_variables" jsonb;

-- A plaintext env row is a jsonb OBJECT; a sealed one is a jsonb STRING scalar
-- beginning with the `enc:v1:` prefix (`#>> '{}'` unwraps a scalar to text).
DO $$
DECLARE
    column_name text;
    plaintext_count integer;
BEGIN
    FOREACH column_name IN ARRAY ARRAY[
        'services.environment_variables',
        'preview_environments.environment_variables',
        'deployment_rules.environment_variables'
    ]
    LOOP
        EXECUTE format(
            'SELECT count(*) FROM %I WHERE jsonb_typeof(%I) = %L ' ||
            'AND (%I #>> ''{}'') NOT LIKE ''enc:v1:%%''',
            split_part(column_name, '.', 1),
            split_part(column_name, '.', 2),
            'object',
            split_part(column_name, '.', 2)
        )
        INTO plaintext_count;

        IF plaintext_count > 0 THEN
            RAISE WARNING
                '%: % row(s) still hold plaintext environment variables. Run '
                '`reseal-secrets --apply --seal-plaintext` (BFF CLI) before '
                'serving env reads, or those rows cannot be opened.',
                column_name, plaintext_count;
        END IF;
    END LOOP;
END $$;
