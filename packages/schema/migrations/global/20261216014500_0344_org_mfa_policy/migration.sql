-- 0344_org_mfa_policy.sql
-- H06: organization-scoped MFA/passkey policy rows beside the platform singleton.
--
-- The platform row keeps id = 'platform' and organization_id NULL. Each organization
-- row uses id = 'org:<organizationId>' with organization_id set; the scope-coherence
-- CHECK enforces exactly these two shapes. Everything is guarded so a restored volume
-- that kept the DDL but lost the migration journal can re-run this safely.

ALTER TABLE "auth_mfa_policy"
    ADD COLUMN IF NOT EXISTS "organization_id" text;
--> statement-breakpoint

ALTER TABLE "auth_mfa_policy"
    DROP CONSTRAINT IF EXISTS "auth_mfa_policy_organization_id_fkey";
--> statement-breakpoint

ALTER TABLE "auth_mfa_policy"
    ADD CONSTRAINT "auth_mfa_policy_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "auth_mfa_policy_organization_id_idx"
    ON "auth_mfa_policy" ("organization_id");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "auth_mfa_policy_organization_uidx"
    ON "auth_mfa_policy" ("organization_id")
    WHERE "organization_id" IS NOT NULL;
--> statement-breakpoint

ALTER TABLE "auth_mfa_policy"
    DROP CONSTRAINT IF EXISTS "auth_mfa_policy_scope_coherence_check";
--> statement-breakpoint

ALTER TABLE "auth_mfa_policy"
    ADD CONSTRAINT "auth_mfa_policy_scope_coherence_check"
    CHECK (
        ("organization_id" IS NULL AND "id" = 'platform')
        OR ("organization_id" IS NOT NULL AND "id" LIKE 'org:%')
    );
--> statement-breakpoint
