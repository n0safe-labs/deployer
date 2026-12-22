-- 0352_feature_flag_schedules.sql
-- H07: scheduled feature-flag changes, approval decisions and approval delegations.
-- Idempotent: a restored volume that kept the DDL but lost the migration journal re-runs safely.

CREATE TABLE IF NOT EXISTS "feature_flag_approval_delegations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "delegator_id" text NOT NULL,
    "delegate_id" text NOT NULL,
    "scope_kind" text DEFAULT 'organization' NOT NULL,
    "flag_id" uuid,
    "starts_at" timestamp with time zone NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "revoked_at" timestamp with time zone,
    "revoked_by" text,
    "note" text DEFAULT '' NOT NULL,
    "created_by" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "feature_flag_approval_delegations_scope_kind_check" CHECK ("scope_kind" IN ('organization', 'flag')),
    CONSTRAINT "feature_flag_approval_delegations_scope_coherence_check" CHECK ((
        ("scope_kind" = 'organization' AND "flag_id" IS NULL)
        OR ("scope_kind" = 'flag' AND "flag_id" IS NOT NULL)
    )),
    CONSTRAINT "feature_flag_approval_delegations_window_check" CHECK ("expires_at" > "starts_at"),
    CONSTRAINT "feature_flag_approval_delegations_not_self_check" CHECK ("delegate_id" <> "delegator_id"),
    CONSTRAINT "feature_flag_approval_delegations_flag_id_feature_flags_id_fk" FOREIGN KEY ("flag_id") REFERENCES "feature_flags"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feature_flag_approval_delegations_org_delegate_expires_idx" ON "feature_flag_approval_delegations" ("organization_id", "delegate_id", "expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feature_flag_approval_delegations_org_delegator_idx" ON "feature_flag_approval_delegations" ("organization_id", "delegator_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "feature_flag_schedules" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "flag_id" uuid NOT NULL,
    "flag_scope_kind" text NOT NULL,
    "scope_ref" text NOT NULL,
    "patch" jsonb NOT NULL,
    "base_row_version" integer NOT NULL,
    "scheduled_for" timestamp with time zone NOT NULL,
    "status" text DEFAULT 'pending_approval' NOT NULL,
    "requested_by" text NOT NULL,
    "approved_by" text,
    "approved_at" timestamp with time zone,
    "applied_at" timestamp with time zone,
    "applied_by" text,
    "failure_code" text,
    "failure_reason" text,
    "cancelled_by" text,
    "cancelled_at" timestamp with time zone,
    "cancel_note" text DEFAULT '' NOT NULL,
    "note" text DEFAULT '' NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "feature_flag_schedules_status_check" CHECK ("status" IN ('pending_approval', 'approved', 'applied', 'rejected', 'cancelled', 'refused')),
    CONSTRAINT "feature_flag_schedules_base_row_version_check" CHECK ("base_row_version" >= 1),
    CONSTRAINT "feature_flag_schedules_patch_object_check" CHECK (jsonb_typeof("patch") = 'object'),
    CONSTRAINT "feature_flag_schedules_failure_code_check" CHECK ("failure_code" IS NULL OR "failure_code" IN ('flag_change_pending_approval', 'flag_schedule_conflict')),
    CONSTRAINT "feature_flag_schedules_flag_id_feature_flags_id_fk" FOREIGN KEY ("flag_id") REFERENCES "feature_flags"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feature_flag_schedules_org_status_scheduled_idx" ON "feature_flag_schedules" ("organization_id", "status", "scheduled_for");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feature_flag_schedules_org_flag_scheduled_idx" ON "feature_flag_schedules" ("organization_id", "flag_id", "scheduled_for");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "feature_flag_change_approvals" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "schedule_id" uuid NOT NULL,
    "approver_id" text NOT NULL,
    "decision" text NOT NULL,
    "reason" text DEFAULT '' NOT NULL,
    "delegation_id" uuid,
    "decided_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "feature_flag_change_approvals_decision_check" CHECK ("decision" IN ('approved', 'rejected')),
    CONSTRAINT "feature_flag_change_approvals_schedule_id_feature_flag_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "feature_flag_schedules"("id") ON DELETE CASCADE,
    CONSTRAINT "feature_flag_change_approvals_delegation_id_feature_flag_approval_delegations_id_fk" FOREIGN KEY ("delegation_id") REFERENCES "feature_flag_approval_delegations"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "feature_flag_change_approvals_schedule_approver_uidx" ON "feature_flag_change_approvals" ("schedule_id", "approver_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feature_flag_change_approvals_org_approver_idx" ON "feature_flag_change_approvals" ("organization_id", "approver_id");
