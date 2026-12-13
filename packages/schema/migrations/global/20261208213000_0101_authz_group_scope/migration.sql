-- 0101_authz_group_scope.sql
-- The role/assignment scope vocabulary gains `group` for the group tree. The grant CHECK must accept it;
-- the roles table has no CHECK, only the Drizzle type, which the schema change widens.

ALTER TABLE "authz_grants" DROP CONSTRAINT "authz_grants_scope_type_check";
--> statement-breakpoint
ALTER TABLE "authz_grants" ADD CONSTRAINT "authz_grants_scope_type_check"
    CHECK ("scope_type" in ('platform', 'project', 'group', 'environment', 'service', 'node', 'node_selector'));
