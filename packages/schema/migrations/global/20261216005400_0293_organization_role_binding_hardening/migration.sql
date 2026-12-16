-- 0293_organization_role_binding_hardening.sql
-- G06 feature 1: make organization role bindings safe for scoped RBAC.
--
-- ── WHY A PARTIAL UNIQUE INDEX ──────────────────────────────────────────────
-- 0119 created a unique index over
-- (organization_id, subject_type, subject_id, role, scope_type, scope_id), but
-- Postgres treats NULLs as distinct. An organization-wide binding has a NULL
-- scope_id, so two identical org-wide bindings were allowed. The partial unique
-- index below closes that hole for NULL scope_id; the original index still
-- rejects duplicates for every non-null scope.
--
-- ── WHY A SCOPE COHERENCE CHECK ─────────────────────────────────────────────
-- `scope_type` says what `scope_id` names. An organization-scoped binding has no
-- target row, so scope_id must be NULL; every narrower scope (project,
-- environment, service) must name its target. The check is dropped and re-added
-- by name so a restored volume that kept the DDL while losing the migration
-- journal can re-run this safely.
--
-- ── LOOKUP INDEXES ──────────────────────────────────────────────────────────
-- Effective-access resolution reads a tenant's bindings by subject (user, group
-- or service) and by scope target; the two indexes keep those reads off a full
-- organization scan.

CREATE UNIQUE INDEX IF NOT EXISTS "organization_role_binding_org_wide_uidx"
    ON "organization_role_binding" (
        "organization_id", "subject_type", "subject_id", "role", "scope_type"
    )
    WHERE "scope_id" IS NULL;
--> statement-breakpoint

ALTER TABLE "organization_role_binding"
    DROP CONSTRAINT IF EXISTS "organization_role_binding_scope_coherence_check";
--> statement-breakpoint

ALTER TABLE "organization_role_binding"
    ADD CONSTRAINT "organization_role_binding_scope_coherence_check"
    CHECK (
        ("scope_type" = 'organization' AND "scope_id" IS NULL)
        OR ("scope_type" <> 'organization' AND "scope_id" IS NOT NULL)
    );
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "organization_role_binding_subject_idx"
    ON "organization_role_binding" (
        "organization_id", "subject_type", "subject_id"
    );
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "organization_role_binding_scope_idx"
    ON "organization_role_binding" (
        "organization_id", "scope_type", "scope_id"
    );
