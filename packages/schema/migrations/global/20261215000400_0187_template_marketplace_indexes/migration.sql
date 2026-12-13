-- 0187_template_marketplace_indexes.sql
-- D03: indexes for the marketplace browse read.
--
-- The browse loads every active app/database row, groups by key, and counts
-- installations per template. These indexes keep that read off sequential
-- scans as the catalogue grows; both are `IF NOT EXISTS` so a re-run is a
-- no-op.

CREATE INDEX IF NOT EXISTS "deployment_templates_kind_status_idx"
    ON "deployment_templates" ("kind", "status");

CREATE INDEX IF NOT EXISTS "template_installations_template_idx"
    ON "template_installations" ("template_id");
