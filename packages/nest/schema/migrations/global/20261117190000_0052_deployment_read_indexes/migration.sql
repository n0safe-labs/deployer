-- DEPLOY-014/EFF-234 + EFF-235 performance: the queue's own tables were indexed, but the
-- `deployments` and `deployment_logs` tables were not. Every queue tick's boot reconciliation
-- scanned `deployments` by status, the service page read it by service, and the build-output sink
-- read `deployment_logs` by deployment, all without an index. Additive; no data change.
CREATE INDEX IF NOT EXISTS "deployments_status_created_idx" ON "deployments" USING btree ("status","created_at");
CREATE INDEX IF NOT EXISTS "deployments_service_created_idx" ON "deployments" USING btree ("service_id","created_at");
CREATE INDEX IF NOT EXISTS "deployments_created_idx" ON "deployments" USING btree ("created_at");

CREATE INDEX IF NOT EXISTS "deployment_logs_deployment_timestamp_idx" ON "deployment_logs" USING btree ("deployment_id","timestamp");

-- The claim filters on (status, available_at) and orders by (available_at, created_at); this index
-- serves both so the claim does not sort the queued set. The list path filters by status and orders
-- by created_at.
CREATE INDEX IF NOT EXISTS "deployment_queue_jobs_claim_order_idx" ON "deployment_queue_jobs" USING btree ("status","available_at","created_at");
CREATE INDEX IF NOT EXISTS "deployment_queue_jobs_status_created_idx" ON "deployment_queue_jobs" USING btree ("status","created_at");
