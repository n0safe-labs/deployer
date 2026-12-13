-- W1-27: indexes for paging and filtering (AUDIT §4.10, wave-4/40 performance budget).
-- Additive only: no column, constraint or default is changed.
--
-- All are plain btree, not CONCURRENTLY: the migrator applies each file inside a
-- transaction, where CREATE INDEX CONCURRENTLY is rejected. A large table needs the
-- same statements run by hand outside the migration (see the PR note on lock risk).

CREATE INDEX IF NOT EXISTS "deployments_created_at_idx" ON "deployments" USING btree ("created_at" DESC);
CREATE INDEX IF NOT EXISTS "deployments_service_created_idx" ON "deployments" USING btree ("service_id","created_at" DESC);
CREATE INDEX IF NOT EXISTS "deployments_status_created_idx" ON "deployments" USING btree ("status","created_at" DESC);
CREATE INDEX IF NOT EXISTS "deployments_environment_created_idx" ON "deployments" USING btree ("environment_id","created_at" DESC);
CREATE INDEX IF NOT EXISTS "deployment_logs_deployment_timestamp_idx" ON "deployment_logs" USING btree ("deployment_id","timestamp");
CREATE INDEX IF NOT EXISTS "services_project_id_idx" ON "services" USING btree ("project_id");
