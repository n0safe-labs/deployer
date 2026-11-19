-- Database-per-service: health owns `health_checks` / `service_health_configs`, `services` is project's.
-- A foreign key cannot span two databases, so the link becomes a plain `service_id` column.
-- Rows of a deleted service are now removed by health on the service-deleted event, not by ON DELETE CASCADE.
ALTER TABLE "health_checks" DROP CONSTRAINT IF EXISTS "health_checks_service_id_services_id_fk";--> statement-breakpoint
ALTER TABLE "service_health_configs" DROP CONSTRAINT IF EXISTS "service_health_configs_service_id_services_id_fk";
