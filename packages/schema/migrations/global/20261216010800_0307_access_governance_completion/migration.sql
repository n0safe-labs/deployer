-- 0307_access_governance_completion.sql
-- G08: complete access governance by widening grant condition kinds and
-- recording access-review reminder attempts (sent or refused with a reason).

ALTER TABLE "authz_grant_conditions"
    DROP CONSTRAINT IF EXISTS "authz_grant_conditions_kind_check";
--> statement-breakpoint

ALTER TABLE "authz_grant_conditions"
    ADD CONSTRAINT "authz_grant_conditions_kind_check"
    CHECK ("kind" IN (
        'owner',
        'environment',
        'time',
        'ip',
        'cidr',
        'ip-range',
        'weekday'
    ));
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "access_review_reminder" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "campaign_id" uuid NOT NULL,
    "requested_by" text NOT NULL,
    "status" text NOT NULL,
    "dependency" text,
    "reason" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "access_review_reminder_campaign_id_access_review_campaign_id_fk"
        FOREIGN KEY ("campaign_id") REFERENCES "access_review_campaign"("id")
        ON DELETE CASCADE,
    CONSTRAINT "access_review_reminder_status_check"
        CHECK ("status" IN ('sent', 'refused')),
    CONSTRAINT "access_review_reminder_reason_check"
        CHECK (length(btrim("reason")) > 0),
    CONSTRAINT "access_review_reminder_refused_dependency_check"
        CHECK ("status" <> 'refused' OR "dependency" IS NOT NULL)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "access_review_reminder_campaign_created_idx"
    ON "access_review_reminder" ("campaign_id", "created_at");
