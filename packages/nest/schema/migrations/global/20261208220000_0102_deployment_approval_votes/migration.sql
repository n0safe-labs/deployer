-- 0102_deployment_approval_votes.sql
-- PROJ-089/DEPLOY-009: N-of-M release approvals.
--
-- `deployment_approvals.required_approvals` is how many distinct eligible people the policy needs.
-- Each person's decision is one `deployment_approval_votes` row; the unique index on
-- (deployment_id, user_id) is the duplicate-vote guard. `break_glass` records an override
-- decision alongside the ordinary approve/reject votes.

ALTER TABLE "deployment_approvals" ADD COLUMN "required_approvals" integer NOT NULL DEFAULT 1;--> statement-breakpoint
CREATE TYPE "deployment_approval_vote_decision" AS ENUM ('approved', 'rejected', 'break_glass');--> statement-breakpoint
CREATE TABLE "deployment_approval_votes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"deployment_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"decision" "deployment_approval_vote_decision" NOT NULL,
	"comment" text,
	"decided_at" timestamp NOT NULL,
	"created_at" timestamp NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX "deployment_approval_votes_deployment_user_idx" ON "deployment_approval_votes" ("deployment_id","user_id");--> statement-breakpoint
CREATE INDEX "deployment_approval_votes_deployment_decided_idx" ON "deployment_approval_votes" ("deployment_id","decided_at");--> statement-breakpoint
ALTER TABLE "deployment_approval_votes" ADD CONSTRAINT "deployment_approval_votes_deployment_id_deployments_id_fkey" FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "deployment_approval_votes" ADD CONSTRAINT "deployment_approval_votes_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;
