-- DEPLOY-080 / PROJ-164: durable deployment RUNS (one cascade or preview graph) and the
-- resource ledger that makes teardown idempotent and restart-safe. Additive.
CREATE TABLE IF NOT EXISTS "deployment_runs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "kind" text NOT NULL,
    "root_service_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "status" text NOT NULL DEFAULT 'running',
    "plan" jsonb NOT NULL,
    "actor" jsonb,
    "error" text,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "updated_at" timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE "deployment_runs"
    ADD CONSTRAINT "deployment_runs_root_service_id_services_id_fk"
    FOREIGN KEY ("root_service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;

CREATE INDEX IF NOT EXISTS "deployment_runs_root_created_idx" ON "deployment_runs" USING btree ("root_service_id","created_at");
CREATE INDEX IF NOT EXISTS "deployment_runs_status_created_idx" ON "deployment_runs" USING btree ("status","created_at");

CREATE TABLE IF NOT EXISTS "deployment_run_resources" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "run_id" uuid NOT NULL,
    "dependency_key" text NOT NULL,
    "mode" text NOT NULL,
    "owned" boolean NOT NULL DEFAULT false,
    "resource_id" text,
    "deployment_id" uuid,
    "released_at" timestamptz,
    "created_at" timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE "deployment_run_resources"
    ADD CONSTRAINT "deployment_run_resources_run_id_deployment_runs_id_fk"
    FOREIGN KEY ("run_id") REFERENCES "public"."deployment_runs"("id") ON DELETE cascade ON UPDATE no action;

CREATE INDEX IF NOT EXISTS "deployment_run_resources_run_idx" ON "deployment_run_resources" USING btree ("run_id");
CREATE UNIQUE INDEX IF NOT EXISTS "deployment_run_resources_run_key_idx" ON "deployment_run_resources" USING btree ("run_id","dependency_key");
-- One live owner per resource name: two previews can never be routed to the same owned resource.
CREATE UNIQUE INDEX IF NOT EXISTS "deployment_run_resources_live_owned_idx" ON "deployment_run_resources" USING btree ("resource_id") WHERE "owned" and "released_at" is null;
