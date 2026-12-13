-- 0099_group_grants.sql
-- Who may act on a group: one user or one role, from viewer to owner.
--
-- A grant is held on one group and applies to that group and every group below it, up to the
-- project root; effective access is the highest role that reaches. `created_by` holds
-- an identity user id but has NO foreign key, so deleting a user does not take
-- their audit trail with it. `subject_type` and `role` are text enums in the
-- Drizzle schema, not database CHECKs, so widening the vocabulary needs no
-- type change.

CREATE TABLE "group_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"group_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"role" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE INDEX "group_grants_group_idx" ON "group_grants" ("group_id");--> statement-breakpoint
CREATE UNIQUE INDEX "group_grants_subject_idx" ON "group_grants" ("group_id","subject_type","subject_id");--> statement-breakpoint
ALTER TABLE "group_grants" ADD CONSTRAINT "group_grants_group_id_groups_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE;