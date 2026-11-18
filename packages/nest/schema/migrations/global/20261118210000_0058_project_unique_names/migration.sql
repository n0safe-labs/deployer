-- PROJ-049 / PROJ-050: names that address a row must be unique inside their project.
--
-- 1) services: one row per (project_id, name). Deploy hooks, manifests and the
--    CLI address a service by name; with duplicates, every lookup picked a row
--    at random and the deploy could land on the wrong service.
-- 2) environments: one row per (project_id, name) AND per (project_id, slug). A
--    deploy reference is matched against both columns, so either collision made
--    `findEnvironmentById`-by-name/slug non-deterministic.
-- 3) service_environments: the (service_id, environment_id) constraint exists
--    since 0020 as raw SQL; it is re-stated with IF NOT EXISTS so a database
--    that was created before it (or restored from a dump that dropped it) is
--    repaired here too, and so the Drizzle schema declaration has a migration.
--
-- Existing duplicates are collapsed to the OLDEST row (lowest created_at, then
-- id) before each index is created, so this migration is safe on a database
-- that already has them. Collapsing a duplicate service/environment deletes the
-- newer row and its cascade, which is the only state that can satisfy the
-- constraint; the survivors keep their deployments.
DELETE FROM "services" AS "duplicate"
USING "services" AS "keeper"
WHERE "duplicate"."project_id" = "keeper"."project_id"
  AND "duplicate"."name" = "keeper"."name"
  AND ("duplicate"."created_at", "duplicate"."id") > ("keeper"."created_at", "keeper"."id");
--> statement-breakpoint

DELETE FROM "environments" AS "duplicate"
USING "environments" AS "keeper"
WHERE "duplicate"."project_id" = "keeper"."project_id"
  AND "duplicate"."name" = "keeper"."name"
  AND ("duplicate"."created_at", "duplicate"."id") > ("keeper"."created_at", "keeper"."id");
--> statement-breakpoint

DELETE FROM "environments" AS "duplicate"
USING "environments" AS "keeper"
WHERE "duplicate"."project_id" = "keeper"."project_id"
  AND "duplicate"."slug" = "keeper"."slug"
  AND ("duplicate"."created_at", "duplicate"."id") > ("keeper"."created_at", "keeper"."id");
--> statement-breakpoint

DELETE FROM "service_environments" AS "duplicate"
USING "service_environments" AS "keeper"
WHERE "duplicate"."service_id" = "keeper"."service_id"
  AND "duplicate"."environment_id" = "keeper"."environment_id"
  AND ("duplicate"."created_at", "duplicate"."id") > ("keeper"."created_at", "keeper"."id");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "services_project_name_uniq" ON "services" USING btree ("project_id","name");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "environments_project_name_uniq" ON "environments" USING btree ("project_id","name");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "environments_project_slug_uniq" ON "environments" USING btree ("project_id","slug");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "service_environments_unique" ON "service_environments" USING btree ("service_id","environment_id");
