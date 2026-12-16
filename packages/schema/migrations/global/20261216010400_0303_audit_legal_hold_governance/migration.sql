-- 0303_audit_legal_hold_governance.sql
-- G08: legal holds gain tenant scope and a governance workflow (request,
-- approve, reject, release). Existing holds are backfilled as approved active
-- holds (or released holds when released_at is set), so no historical promise
-- is lost.
--
-- Every column, constraint and index is added conditionally or dropped and
-- re-added by name so a restored volume that kept the DDL but lost the
-- migration journal can re-run this safely.

ALTER TABLE "audit_legal_holds"
    ADD COLUMN IF NOT EXISTS "organization_id" text;
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    ADD COLUMN IF NOT EXISTS "requested_by" text;
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    ADD COLUMN IF NOT EXISTS "approved_by" text;
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    ADD COLUMN IF NOT EXISTS "rejected_by" text;
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    ADD COLUMN IF NOT EXISTS "rejected_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    ADD COLUMN IF NOT EXISTS "rejection_reason" text;
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'active' NOT NULL;
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    DROP CONSTRAINT IF EXISTS "audit_legal_holds_organization_id_fk";
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    ADD CONSTRAINT "audit_legal_holds_organization_id_fk"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

UPDATE "audit_legal_holds"
    SET "status" = 'released'
    WHERE "released_at" IS NOT NULL;
--> statement-breakpoint

UPDATE "audit_legal_holds"
    SET "approved_by" = COALESCE("approved_by", "created_by"),
        "approved_at" = COALESCE("approved_at", "created_at")
    WHERE "status" IN ('active', 'released');
--> statement-breakpoint

UPDATE "audit_legal_holds"
    SET "requested_by" = COALESCE("requested_by", "created_by");
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    ALTER COLUMN "requested_by" SET NOT NULL;
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    DROP CONSTRAINT IF EXISTS "audit_legal_holds_status_check";
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    ADD CONSTRAINT "audit_legal_holds_status_check"
    CHECK ("status" IN ('pending', 'active', 'rejected', 'released'));
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    DROP CONSTRAINT IF EXISTS "audit_legal_holds_governance_check";
--> statement-breakpoint

ALTER TABLE "audit_legal_holds"
    ADD CONSTRAINT "audit_legal_holds_governance_check"
    CHECK (
        (
            "status" = 'pending'
            AND "released_at" IS NULL
            AND "released_by" IS NULL
            AND "approved_by" IS NULL
            AND "approved_at" IS NULL
            AND "rejected_by" IS NULL
            AND "rejected_at" IS NULL
            AND "rejection_reason" IS NULL
        )
        OR (
            "status" = 'active'
            AND "approved_by" IS NOT NULL
            AND "approved_at" IS NOT NULL
            AND "rejected_by" IS NULL
            AND "rejected_at" IS NULL
            AND "rejection_reason" IS NULL
            AND "released_by" IS NULL
            AND "released_at" IS NULL
        )
        OR (
            "status" = 'released'
            AND "approved_by" IS NOT NULL
            AND "approved_at" IS NOT NULL
            AND "released_by" IS NOT NULL
            AND "released_at" IS NOT NULL
            AND "rejected_by" IS NULL
            AND "rejected_at" IS NULL
            AND "rejection_reason" IS NULL
        )
        OR (
            "status" = 'rejected'
            AND "rejected_by" IS NOT NULL
            AND "rejected_at" IS NOT NULL
            AND "rejection_reason" IS NOT NULL
            AND length(btrim("rejection_reason")) > 0
            AND "approved_by" IS NULL
            AND "approved_at" IS NULL
            AND "released_by" IS NULL
            AND "released_at" IS NULL
        )
    );
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "audit_legal_holds_org_scope_status_idx"
    ON "audit_legal_holds" ("organization_id", "scope", "status");
