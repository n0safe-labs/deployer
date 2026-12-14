-- 0213_project_transfer_offers.sql
-- E02: project ownership-transfer offers (migration 0213).
-- See packages/schema/src/global/project/transfer-offer.ts, which declares
-- the same objects.
--
-- ── WHY AN OFFER, NOT AN IMMEDIATE HAND-OVER ────────────────────────────────
-- The owner proposes and the target must accept before `projects.owner_id`
-- moves. The `preview` JSONB freezes what the target was shown (role and
-- capability changes, quota and billing notes) so acceptance applies the
-- preview that was accepted, not whatever memberships look like later;
-- the service re-checks the refusal conditions at accept time.
--
-- ── WHY THE PARTIAL UNIQUE INDEX ────────────────────────────────────────────
-- At most one `pending` offer per project: a second proposal while one is
-- live is a `TRANSFER_PENDING` refusal, not a competing offer. Resolved
-- rows leave the index and stay as the audit trail of the hand-over.
--
-- ── TIMESTAMPS ──────────────────────────────────────────────────────────────
-- Plain `timestamp` (no time zone), matching the drizzle schema and the
-- neighbouring project tables (`projects`, `watch_subscriptions`).
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that kept
-- the DDL but lost the journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "project_transfer_offer" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "project_id" uuid NOT NULL,
    "from_user_id" text NOT NULL,
    "to_user_id" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "preview" jsonb NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "expires_at" timestamp NOT NULL,
    "resolved_at" timestamp,
    "resolved_by" text,
    CONSTRAINT "project_transfer_offer_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE,
    CONSTRAINT "project_transfer_offer_from_user_id_user_id_fk"
        FOREIGN KEY ("from_user_id") REFERENCES "user"("id")
        ON DELETE CASCADE,
    CONSTRAINT "project_transfer_offer_to_user_id_user_id_fk"
        FOREIGN KEY ("to_user_id") REFERENCES "user"("id")
        ON DELETE CASCADE,
    CONSTRAINT "project_transfer_offer_resolved_by_user_id_fk"
        FOREIGN KEY ("resolved_by") REFERENCES "user"("id")
        ON DELETE SET NULL,
    CONSTRAINT "project_transfer_offer_status_check"
        CHECK ("status" IN ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
    CONSTRAINT "project_transfer_offer_from_to_check"
        CHECK ("from_user_id" <> "to_user_id")
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "project_transfer_offer_project_idx"
    ON "project_transfer_offer" ("project_id");
--> statement-breakpoint

-- "Offers awaiting me", per status.
CREATE INDEX IF NOT EXISTS "project_transfer_offer_to_idx"
    ON "project_transfer_offer" ("to_user_id", "status");
--> statement-breakpoint

-- At most one live offer per project.
CREATE UNIQUE INDEX IF NOT EXISTS "project_transfer_offer_pending_uidx"
    ON "project_transfer_offer" ("project_id")
    WHERE "status" = 'pending';
