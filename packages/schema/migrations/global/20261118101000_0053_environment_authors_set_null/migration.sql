-- OWNERSHIP-02: deleting a user must not destroy the content they created.
--
-- Before: five `*_created_by` / `promoted_by` FKs were NOT NULL + ON DELETE cascade, so
-- `DELETE FROM "user" WHERE id = …` took environments, environment variables (with their
-- encrypted secret values), environment templates, variable templates and promotion history
-- with it. The service layer never intended that: an "author" is provenance, not an owner.
--
-- After: the column is nullable and the FK is ON DELETE set null. The row survives with an
-- unnamed actor; a reader renders "Unknown user" instead of losing the row.
--
-- Constraint names are unchanged, so nothing has to relearn them. SET NULL (not SET DEFAULT)
-- because there is no default author to point at.

-- environments
ALTER TABLE "environments" DROP CONSTRAINT IF EXISTS "environments_created_by_user_id_fk";
ALTER TABLE "environments" ALTER COLUMN "created_by" DROP NOT NULL;
ALTER TABLE "environments" ADD CONSTRAINT "environments_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;

-- environment_variables (values are encrypted; the row is the last copy of the ciphertext)
ALTER TABLE "environment_variables" DROP CONSTRAINT IF EXISTS "environment_variables_created_by_user_id_fk";
ALTER TABLE "environment_variables" ALTER COLUMN "created_by" DROP NOT NULL;
ALTER TABLE "environment_variables" ADD CONSTRAINT "environment_variables_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;

-- environment_templates
ALTER TABLE "environment_templates" DROP CONSTRAINT IF EXISTS "environment_templates_created_by_user_id_fk";
ALTER TABLE "environment_templates" ALTER COLUMN "created_by" DROP NOT NULL;
ALTER TABLE "environment_templates" ADD CONSTRAINT "environment_templates_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;

-- variable_templates
ALTER TABLE "variable_templates" DROP CONSTRAINT IF EXISTS "variable_templates_created_by_user_id_fk";
ALTER TABLE "variable_templates" ALTER COLUMN "created_by" DROP NOT NULL;
ALTER TABLE "variable_templates" ADD CONSTRAINT "variable_templates_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;

-- environment_promotions (promotion history)
ALTER TABLE "environment_promotions" DROP CONSTRAINT IF EXISTS "environment_promotions_promoted_by_user_id_fk";
ALTER TABLE "environment_promotions" ALTER COLUMN "promoted_by" DROP NOT NULL;
ALTER TABLE "environment_promotions" ADD CONSTRAINT "environment_promotions_promoted_by_user_id_fk" FOREIGN KEY ("promoted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;

-- DOWN (no down-migration runner exists; run by hand to revert).
-- DROP NOT NULL is reversible only if no row was orphaned in the meantime: the re-add of
-- NOT NULL fails while any author is NULL. Backfill first, e.g.
--   UPDATE "environments" SET "created_by" = :admin WHERE "created_by" IS NULL;
--
-- ALTER TABLE "environments" DROP CONSTRAINT IF EXISTS "environments_created_by_user_id_fk";
-- ALTER TABLE "environments" ALTER COLUMN "created_by" SET NOT NULL;
-- ALTER TABLE "environments" ADD CONSTRAINT "environments_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--
-- ALTER TABLE "environment_variables" DROP CONSTRAINT IF EXISTS "environment_variables_created_by_user_id_fk";
-- ALTER TABLE "environment_variables" ALTER COLUMN "created_by" SET NOT NULL;
-- ALTER TABLE "environment_variables" ADD CONSTRAINT "environment_variables_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--
-- ALTER TABLE "environment_templates" DROP CONSTRAINT IF EXISTS "environment_templates_created_by_user_id_fk";
-- ALTER TABLE "environment_templates" ALTER COLUMN "created_by" SET NOT NULL;
-- ALTER TABLE "environment_templates" ADD CONSTRAINT "environment_templates_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--
-- ALTER TABLE "variable_templates" DROP CONSTRAINT IF EXISTS "variable_templates_created_by_user_id_fk";
-- ALTER TABLE "variable_templates" ALTER COLUMN "created_by" SET NOT NULL;
-- ALTER TABLE "variable_templates" ADD CONSTRAINT "variable_templates_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--
-- ALTER TABLE "environment_promotions" DROP CONSTRAINT IF EXISTS "environment_promotions_promoted_by_user_id_fk";
-- ALTER TABLE "environment_promotions" ALTER COLUMN "promoted_by" SET NOT NULL;
-- ALTER TABLE "environment_promotions" ADD CONSTRAINT "environment_promotions_promoted_by_user_id_fk" FOREIGN KEY ("promoted_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
