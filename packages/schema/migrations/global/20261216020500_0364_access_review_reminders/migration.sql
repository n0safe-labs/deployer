-- 0364_access_review_reminders.sql
-- H10 F2: access-review reminder settings/state and hashed reviewer assignment tokens.
-- Idempotent: a restored volume that kept the DDL but lost the migration journal re-runs safely.

CREATE TABLE IF NOT EXISTS "access_review_reminder_settings" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "enabled" boolean DEFAULT false NOT NULL,
    "cadence_hours" integer DEFAULT 24 NOT NULL,
    "max_reminders_per_campaign" integer DEFAULT 5 NOT NULL,
    "updated_by" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "access_review_reminder_settings_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE,
    CONSTRAINT "access_review_reminder_settings_cadence_check" CHECK ("cadence_hours" between 1 and 168),
    CONSTRAINT "access_review_reminder_settings_max_check" CHECK ("max_reminders_per_campaign" between 1 and 20),
    CONSTRAINT "access_review_reminder_settings_updated_by_check" CHECK (length(btrim("updated_by")) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "access_review_reminder_settings_org_uidx" ON "access_review_reminder_settings" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "access_review_reminder_state" (
    "campaign_id" uuid PRIMARY KEY NOT NULL,
    "organization_id" text NOT NULL,
    "last_attempt_at" timestamp with time zone,
    "last_sent_at" timestamp with time zone,
    "last_status" text,
    "last_dependency" text,
    "attempt_count" integer DEFAULT 0 NOT NULL,
    "sent_count" integer DEFAULT 0 NOT NULL,
    "lease_owner" text,
    "lease_expires_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "access_review_reminder_state_campaign_id_access_review_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "access_review_campaign"("id") ON DELETE CASCADE,
    CONSTRAINT "access_review_reminder_state_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE,
    CONSTRAINT "access_review_reminder_state_last_status_check" CHECK ("last_status" is null or "last_status" in ('sent', 'refused')),
    CONSTRAINT "access_review_reminder_state_attempt_count_check" CHECK ("attempt_count" >= 0),
    CONSTRAINT "access_review_reminder_state_sent_count_check" CHECK ("sent_count" >= 0),
    CONSTRAINT "access_review_reminder_state_lease_check" CHECK (("lease_owner" is null and "lease_expires_at" is null) or ("lease_owner" is not null and "lease_expires_at" is not null))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "access_review_reminder_state_org_lease_idx" ON "access_review_reminder_state" ("organization_id", "lease_expires_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "access_review_reviewer_assignments" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "campaign_id" uuid NOT NULL,
    "organization_id" text NOT NULL,
    "reviewer_user_id" text NOT NULL,
    "token_hash" text NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "revoked_at" timestamp with time zone,
    "revoked_by" text,
    "created_by" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "access_review_reviewer_assignments_campaign_id_access_review_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "access_review_campaign"("id") ON DELETE CASCADE,
    CONSTRAINT "access_review_reviewer_assignments_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE,
    CONSTRAINT "access_review_reviewer_assignments_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "access_review_reviewer_assignments_reviewer_user_check" CHECK (length(btrim("reviewer_user_id")) > 0),
    CONSTRAINT "access_review_reviewer_assignments_created_by_check" CHECK (length(btrim("created_by")) > 0),
    CONSTRAINT "access_review_reviewer_assignments_revoke_coherence_check" CHECK (("revoked_at" is null and "revoked_by" is null) or ("revoked_at" is not null and "revoked_by" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "access_review_reviewer_assignments_token_hash_uidx" ON "access_review_reviewer_assignments" ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "access_review_reviewer_assignments_campaign_created_idx" ON "access_review_reviewer_assignments" ("campaign_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "access_review_reviewer_assignments_org_reviewer_idx" ON "access_review_reviewer_assignments" ("organization_id", "reviewer_user_id");
