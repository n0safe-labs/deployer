-- 0138_access_reviews.sql
-- B07: access recertification campaigns over the real grants.
--
-- ── WHY THREE TABLES ────────────────────────────────────────────────────────
-- A campaign is the cycle (who reviews what, when it is due, whether it recurs).
-- An item is one frozen grant inside that cycle, carrying the reviewer's
-- decision and the result of the identity write. An event is the append-only
-- history the auditor export and an incident review read. Keeping them apart is
-- what makes "the same campaign completed twice" a state question (campaign)
-- rather than a duplicate-row question (item).
--
-- ── WHY `grant_key` IS STORED ───────────────────────────────────────────────
-- The snapshot can be re-run (a start retried after a network failure). The
-- unique index `(campaign_id, grant_key)` makes that re-run insert nothing the
-- second time. `grant_key` is the SHA-256 of the canonical (kind, grant_ref),
-- computed by the BFF, so the database never has to parse JSON to deduplicate.
--
-- ── WHY THE ITEM SURVIVES A FAILED REVOKE ──────────────────────────────────
-- `apply_error` records the refusal. The campaign stays `active`; a completion
-- that hides a failed revoke would be a false compliance claim.
--
-- ── WHY `previous_campaign_id` HAS A PARTIAL UNIQUE INDEX ──────────────────
-- Completion creates the next cycle. If the completion response is lost and the
-- caller retries, the second attempt must find the successor, not create a
-- second one. NULL is excluded because the first campaign of a chain has no
-- predecessor.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has
-- the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "access_review_campaign" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "name" text NOT NULL,
    "scope" text NOT NULL,
    "project_id" text,
    "status" text DEFAULT 'draft' NOT NULL,
    "recurrence" text DEFAULT 'none' NOT NULL,
    "due_at" timestamp with time zone,
    "reviewer_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "created_by" text NOT NULL,
    "started_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "previous_campaign_id" uuid,
    "next_due_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "access_review_campaign_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE,
    CONSTRAINT "access_review_campaign_scope_check"
        CHECK ("scope" IN ('organization', 'project')),
    CONSTRAINT "access_review_campaign_scope_project_check"
        CHECK (
            ("scope" = 'organization' AND "project_id" IS NULL)
            OR ("scope" = 'project' AND "project_id" IS NOT NULL)
        ),
    CONSTRAINT "access_review_campaign_status_check"
        CHECK ("status" IN ('draft', 'active', 'completed', 'cancelled')),
    CONSTRAINT "access_review_campaign_recurrence_check"
        CHECK ("recurrence" IN ('none', 'monthly', 'quarterly', 'annual'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "access_review_campaign_org_created_idx"
    ON "access_review_campaign" ("organization_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "access_review_campaign_org_status_idx"
    ON "access_review_campaign" ("organization_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "access_review_campaign_project_idx"
    ON "access_review_campaign" ("project_id");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "access_review_campaign_previous_uidx"
    ON "access_review_campaign" ("previous_campaign_id")
    WHERE "previous_campaign_id" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "access_review_item" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "campaign_id" uuid NOT NULL,
    "subject_user_id" text NOT NULL,
    "subject_label" text NOT NULL,
    "grant_kind" text NOT NULL,
    "grant_ref" jsonb NOT NULL,
    "grant_snapshot" jsonb NOT NULL,
    "grant_key" text NOT NULL,
    "decision" text,
    "decided_by" text,
    "decided_at" timestamp with time zone,
    "note" text,
    "applied_at" timestamp with time zone,
    "apply_error" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "access_review_item_campaign_id_access_review_campaign_id_fk"
        FOREIGN KEY ("campaign_id") REFERENCES "access_review_campaign"("id")
        ON DELETE CASCADE,
    CONSTRAINT "access_review_item_grant_kind_check"
        CHECK ("grant_kind" IN ('organization_member', 'role_grant')),
    CONSTRAINT "access_review_item_decision_check"
        CHECK ("decision" IS NULL OR "decision" IN ('keep', 'revoke', 'flag'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "access_review_item_campaign_grant_uidx"
    ON "access_review_item" ("campaign_id", "grant_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "access_review_item_campaign_subject_idx"
    ON "access_review_item" ("campaign_id", "subject_label", "grant_key");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "access_review_event" (
    "id" bigserial PRIMARY KEY NOT NULL,
    "campaign_id" uuid NOT NULL,
    "item_id" uuid,
    "kind" text NOT NULL,
    "actor_user_id" text,
    "detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "access_review_event_campaign_id_access_review_campaign_id_fk"
        FOREIGN KEY ("campaign_id") REFERENCES "access_review_campaign"("id")
        ON DELETE CASCADE,
    CONSTRAINT "access_review_event_kind_check"
        CHECK ("kind" IN ('campaign-created', 'campaign-started', 'decision-recorded', 'applied', 'apply-failed', 'completed', 'cancelled', 'recurred'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "access_review_event_campaign_idx"
    ON "access_review_event" ("campaign_id", "id");
