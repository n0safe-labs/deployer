-- 0175_oidc_workload_identities.sql
-- C09: OIDC workload identities — the federation binding between an
-- external issuer's subject and the access a workload may exchange it for.
-- Declared under global/platform/ in this bundle; owned by identity (the
-- ownership-registry entry is applied at integration).
--
-- ── WHY A BINDING, NOT A TOKEN TABLE ───────────────────────────────────────
-- This row answers "may this (issuer, subject, audience) act as what here?"
-- It is not a credential store. Scoped tokens reuse the live Better Auth
-- `apikey` table, which already carries scopeType/scopeId/scopeProjectId,
-- permissions, expiry, rotation lineage and soft revocation; a second
-- token table would fork key handling into two stores to revoke and audit.
-- `apikey` is not altered by this migration.
--
-- ── WHY (issuer, subject, audience) IS UNIQUE ──────────────────────────────
-- The same subject at a different issuer, or for a different audience, is a
-- different workload (or a token meant for someone else). All three claims
-- together name the binding.
--
-- ── WHY SOFT REFERENCES + A SERVICE-ENFORCED CEILING ───────────────────────
-- `project_id` / `environment_id` / `service_id` are soft references to
-- project-owned rows (no FK): registration must not depend on the project
-- tier's transaction, and deleting a project must not cascade a federation
-- binding and its revocation history away. `granted_role` declares the role
-- ceiling; that it does not exceed the granting role is enforced by the
-- service at registration time.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still
-- has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "oidc_workload_identities" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "issuer" text NOT NULL,
    "subject" text NOT NULL,
    "audience" text NOT NULL,
    "name" text DEFAULT '' NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "service_id" uuid,
    "granted_role" text NOT NULL,
    "allowed_scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "max_ttl_seconds" integer,
    "last_exchanged_at" timestamp with time zone,
    "expires_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "created_by" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "oidc_workload_identities_created_by_fk"
        FOREIGN KEY ("created_by") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "oidc_workload_identities_status_check"
        CHECK ("status" IN ('active', 'disabled', 'revoked')),
    CONSTRAINT "oidc_workload_identities_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "oidc_workload_identities_issuer_subject_audience_uidx"
    ON "oidc_workload_identities" ("issuer", "subject", "audience");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "oidc_workload_identities_org_idx"
    ON "oidc_workload_identities" ("organization_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "oidc_workload_identities_project_idx"
    ON "oidc_workload_identities" ("project_id");
