-- Service-scoped environment variables.
--
-- A row with `service_id = NULL` is the environment layer every service receives.
-- A row with a service id shadows an environment-wide key for THAT service only,
-- so the service Variables tab no longer writes a value its siblings inherit.
ALTER TABLE "environment_variables" ADD COLUMN IF NOT EXISTS "service_id" uuid;

ALTER TABLE "environment_variables"
    DROP CONSTRAINT IF EXISTS "environment_variables_service_id_services_id_fk";
ALTER TABLE "environment_variables"
    ADD CONSTRAINT "environment_variables_service_id_services_id_fk"
    FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS "environment_variables_environment_service_idx"
    ON "environment_variables" ("environment_id", "service_id");
