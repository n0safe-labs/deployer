-- FEAT-112: custom roles with project/environment/node scoping.
--
-- The custom-role and assignment tables already exist (`0051_authz_core`): `authz_roles` is the
-- role (kind, scope, permissions) and `authz_grants` is the assignment (subject, role, scope,
-- allow/deny). This migration adds the two facts those tables could not hold:
--
--   1. a role may be BOUND to one resource (`resource_id`), e.g. "Release manager of project X";
--   2. a custom role name is unique across scopes, because the capability snapshot resolves a
--      role by name and two `db-admin` rows at different scopes would be ambiguous.
--
-- No seed and no backfill: the built-in roles keep coming from `roles` (the boot seeder owns
-- them), and a deployment without custom roles has exactly the behaviour it had before.

ALTER TABLE "authz_roles" ADD COLUMN "resource_id" text;
--> statement-breakpoint

ALTER TABLE "authz_roles" ADD COLUMN "rank" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint

CREATE UNIQUE INDEX "authz_roles_name_uidx" ON "authz_roles" USING btree ("name");
--> statement-breakpoint

CREATE INDEX "authz_roles_scope_resource_idx" ON "authz_roles" USING btree ("scope_kind","resource_id");
--> statement-breakpoint

-- The delete guard reads live assignments by role; the existing role index covers it, but the
-- partial predicate is the one the guard actually uses.
CREATE INDEX "authz_grants_role_live_idx" ON "authz_grants" USING btree ("role_id") WHERE "revoked_at" is null;
--> statement-breakpoint

-- A live grant must name a scope kind the role model can resolve. `service` and `node_selector`
-- remain legal for the legacy grant model; the custom-role writer only creates the four product
-- scopes.
ALTER TABLE "authz_grants" ADD CONSTRAINT "authz_grants_scope_type_check"
    CHECK ("scope_type" in ('platform', 'project', 'environment', 'service', 'node', 'node_selector'));
