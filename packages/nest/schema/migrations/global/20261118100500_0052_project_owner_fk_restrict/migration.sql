-- OWNERSHIP-01: a user delete must not cascade into projects.
--
-- Before: projects_owner_id_user_id_fk ... ON DELETE cascade
-- After:  projects_owner_id_user_id_fk ... ON DELETE restrict
--
-- RESTRICT (not NO ACTION) because the guard must fire immediately, not at the end of a
-- deferred transaction: a delete that reaches the FK should fail at that statement, so the
-- caller sees which user still owns content. The service path reassigns or refuses first;
-- this constraint is the backstop for a race, a script or a direct DELETE that skips it.
--
-- Existing rows cannot block this: RESTRICT is evaluated on future deletes, and the FK was
-- already validated by the cascade constraint this replaces (owner_id is NOT NULL).

ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "projects_owner_id_user_id_fk";
ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;

-- DOWN (no down-migration runner exists; run by hand to revert):
--
-- ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "projects_owner_id_user_id_fk";
-- ALTER TABLE "projects" ADD CONSTRAINT "projects_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
