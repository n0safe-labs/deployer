-- FEAT-160: the git-backed config repository's revision ledger.
CREATE TYPE "config_revision_operation" AS ENUM ('apply', 'rollback');
--> statement-breakpoint

CREATE TABLE "config_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"commit_sha" text NOT NULL,
	"parents" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"author_name" text NOT NULL,
	"author_email" text NOT NULL,
	"signature" jsonb NOT NULL,
	"operation" "config_revision_operation" DEFAULT 'apply' NOT NULL,
	"rollback_of" text,
	"expected_plan_hash" text NOT NULL,
	"actual_plan_hash" text NOT NULL,
	"plan" jsonb NOT NULL,
	"applied_by" text,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "config_revisions_applied_by_user_id_fk" FOREIGN KEY ("applied_by") REFERENCES "user"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint

CREATE UNIQUE INDEX "config_revisions_commit_plan_idx" ON "config_revisions" USING btree ("commit_sha","actual_plan_hash");
