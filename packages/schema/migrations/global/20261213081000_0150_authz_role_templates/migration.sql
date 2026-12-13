-- 0150_authz_role_templates.sql
-- C01: the role editor's templates, seeded from `SYSTEM_ROLES_TABLE`.
--
-- ── WHY A TABLE, NOT A CODE CONSTANT ───────────────────────────────────────
-- The editor diffs a role against a named starting point and the BFF renders it
-- without importing the API's code. Seeding the system roles as rows gives the
-- picker a stable slug and a versioned permission set while the catalog stays
-- the authority: the seed is generated from `SYSTEM_ROLES_TABLE` on boot.
--
-- A template is NOT assignable. It has no grant target and no account field, so
-- cloning it cannot create a second live system role.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- `CREATE TABLE/INDEX IF NOT EXISTS`, matching the 0148 style; a re-run after a
-- restored volume is a no-op.

CREATE TABLE IF NOT EXISTS "authz_role_templates" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "slug" text NOT NULL,
    "name" text NOT NULL,
    "label" text NOT NULL,
    "description" text,
    "scope_kind" text NOT NULL,
    "base_role_slug" text,
    "rank" integer DEFAULT 0 NOT NULL,
    "permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "kind" text DEFAULT 'system' NOT NULL,
    "version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "authz_role_templates_slug_key" UNIQUE ("slug"),
    CONSTRAINT "authz_role_templates_kind_check"
        CHECK ("kind" IN ('system', 'custom')),
    CONSTRAINT "authz_role_templates_scope_kind_check"
        CHECK ("scope_kind" IN ('platform', 'project', 'group', 'environment', 'service', 'node'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "authz_role_templates_scope_kind_idx"
    ON "authz_role_templates" ("scope_kind", "kind");
