-- 0229_environment_variable_reference_index.sql
-- E07 feature 3 (`.env` import with dry-run and bulk delete): the bulk-delete
-- referrer scan probes `environment_variables.references` with jsonb
-- containment (`references @> '[{"id": …}]'::jsonb` /
-- `references @> '[{"property": …}]'::jsonb`) to find rows whose persisted
-- dependency list names a deletion target, before the service layer matches
-- precisely. Those probes need a GIN index; without it every preview or
-- delete is a sequential scan of the whole variables table.
--
-- This slot adds ONLY that index. No column, constraint or data change:
-- `references` already exists (jsonb, default '[]') and every writer that
-- resolves a dynamic template rewrites it.
CREATE INDEX IF NOT EXISTS "environment_variables_references_gin_idx"
    ON "environment_variables" USING gin ("references");
