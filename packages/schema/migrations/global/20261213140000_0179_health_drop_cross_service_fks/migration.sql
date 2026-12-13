-- Drop health's cross-service foreign keys (database-per-service).
--
-- `health_checks` and `service_health_configs` used to reference `services` (and
-- `health_checks.environment_id` referenced `environments`), but health now has its own
-- database, where those tables do not exist. Cleanup moves to the `service.deleted` event
-- consumer, so `service_id` stays a plain uuid without a cascade.
--
-- `health_checks.environment_id` was added inline by 0098 as
-- `"environment_id" uuid REFERENCES "environments"("id")`, so Postgres generated the
-- `_fkey` name, not the drizzle name. Both are dropped: leaving the real constraint in
-- place would keep the foreign key this migration exists to remove.
ALTER TABLE "health_checks" DROP CONSTRAINT IF EXISTS "health_checks_service_id_services_id_fk";
--> statement-breakpoint
ALTER TABLE "health_checks" DROP CONSTRAINT IF EXISTS "health_checks_environment_id_environments_id_fk";
--> statement-breakpoint
ALTER TABLE "health_checks" DROP CONSTRAINT IF EXISTS "health_checks_environment_id_fkey";
--> statement-breakpoint
ALTER TABLE "service_health_configs" DROP CONSTRAINT IF EXISTS "service_health_configs_service_id_services_id_fk";
