-- PROJ-089/DEPLOY-009: a production deploy that `requireApprovalForProduction` parks
-- gets the `awaiting_approval` status and one durable approval row. Postgres cannot use a
-- new enum value in the same transaction that adds it, so the value is added first and the
-- table second; nothing inserts an `awaiting_approval` row in this file.
ALTER TYPE "deployment_status" ADD VALUE IF NOT EXISTS 'awaiting_approval' BEFORE 'queued';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'deployment_approval_status') THEN
        CREATE TYPE "deployment_approval_status" AS ENUM ('pending', 'approved', 'rejected', 'expired');
    END IF;
END
$$;

CREATE TABLE IF NOT EXISTS "deployment_approvals" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "deployment_id" uuid NOT NULL,
    "status" "deployment_approval_status" DEFAULT 'pending' NOT NULL,
    "requested_by" text,
    "requested_by_system" text,
    "required_role" text DEFAULT 'maintainer' NOT NULL,
    "decided_by" text,
    "decided_at" timestamp,
    "comment" text,
    "expires_at" timestamp NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "updated_at" timestamp DEFAULT now() NOT NULL,
    CONSTRAINT "deployment_approvals_deployment_id_unique" UNIQUE("deployment_id")
);

ALTER TABLE "deployment_approvals"
    ADD CONSTRAINT "deployment_approvals_deployment_id_deployments_id_fk"
        FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id") ON DELETE cascade;

ALTER TABLE "deployment_approvals"
    ADD CONSTRAINT "deployment_approvals_requested_by_user_id_fk"
        FOREIGN KEY ("requested_by") REFERENCES "user"("id") ON DELETE set null;

ALTER TABLE "deployment_approvals"
    ADD CONSTRAINT "deployment_approvals_decided_by_user_id_fk"
        FOREIGN KEY ("decided_by") REFERENCES "user"("id") ON DELETE set null;

CREATE INDEX IF NOT EXISTS "deployment_approvals_status_expires_idx"
    ON "deployment_approvals" ("status", "expires_at");
