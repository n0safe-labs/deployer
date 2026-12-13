-- 0119_organization.sql
-- B01 — the tenancy core: organizations, members, invitations and role bindings.
--
-- ── WHY THIS IS BACK ───────────────────────────────────────────────────────
-- Migrations 0029/0030 dropped the old organization tables when the product
-- became single-tenant. Everything the platform stores now implicitly belongs to
-- one owner. Tenancy returns as an additive outer boundary: these four tables
-- model the tenant itself, and 0120/0121 attach the existing rows to it.
--
-- ── THE DEFAULT ORGANIZATION KEEPS TODAY'S BEHAVIOUR ───────────────────────
-- One organization with the STABLE id `00000000-0000-0000-0000-000000000001`
-- is seeded for the installation. 0121 makes every existing user a member
-- (platform `superAdmin` → `owner`, `admin` → `admin`, everyone else →
-- `member`), so a current installation keeps operating as a single tenant
-- without a manual setup step. Application code and this migration share the id
-- through `DEFAULT_ORGANIZATION_ID` in
-- `src/global/identity/organization.ts`; the id is also recorded in `app_config`
-- under `tenant.default_organization_id` so a runtime reader does not have to
-- hard-code it.
--
-- ── SINGULAR NAMES ARE DELIBERATE ──────────────────────────────────────────
-- The schema-boundary lint maps a camelCase export to its SQL table name
-- naively (`organizationMember` → `organization_member`). Export and table name
-- are therefore the same singular word; a plural pair would silently bypass the
-- ownership check.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, the seed uses ON CONFLICT DO NOTHING,
-- and the session column/FK are guarded. A restored volume that still has the
-- DDL but lost the migration journal can re-run this safely; an operator-edited
-- organization row is never overwritten.

CREATE TABLE IF NOT EXISTS "organization" (
    "id" text PRIMARY KEY NOT NULL,
    "name" text NOT NULL,
    "slug" text NOT NULL,
    "logo" text,
    "metadata" text,
    "created_by" text,
    "is_default" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "organization_created_by_user_id_fk"
        FOREIGN KEY ("created_by") REFERENCES "user"("id")
        ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "organization_slug_uidx"
    ON "organization" ("slug");

-- At most one default tenant; the partial predicate makes every false row
-- invisible to the index.
CREATE UNIQUE INDEX IF NOT EXISTS "organization_default_uidx"
    ON "organization" ("is_default")
    WHERE "is_default";

CREATE TABLE IF NOT EXISTS "organization_member" (
    "id" text PRIMARY KEY NOT NULL,
    "organization_id" text NOT NULL,
    "user_id" text NOT NULL,
    "role" text DEFAULT 'member' NOT NULL,
    "invited_by" text,
    "joined_at" timestamp with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "organization_member_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE,
    CONSTRAINT "organization_member_user_id_user_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "user"("id")
        ON DELETE CASCADE,
    CONSTRAINT "organization_member_invited_by_user_id_fk"
        FOREIGN KEY ("invited_by") REFERENCES "user"("id")
        ON DELETE SET NULL,
    CONSTRAINT "organization_member_role_check"
        CHECK ("role" IN ('owner', 'admin', 'member', 'viewer'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "organization_member_org_user_uidx"
    ON "organization_member" ("organization_id", "user_id");

CREATE INDEX IF NOT EXISTS "organization_member_org_idx"
    ON "organization_member" ("organization_id");

CREATE INDEX IF NOT EXISTS "organization_member_user_idx"
    ON "organization_member" ("user_id");

CREATE TABLE IF NOT EXISTS "organization_invitation" (
    "id" text PRIMARY KEY NOT NULL,
    "organization_id" text NOT NULL,
    "email" text NOT NULL,
    "role" text NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "token_hash" text NOT NULL,
    "inviter_id" text NOT NULL,
    "accepted_by" text,
    "accepted_at" timestamp with time zone,
    "declined_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "expires_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "organization_invitation_token_hash_unique" UNIQUE("token_hash"),
    CONSTRAINT "organization_invitation_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE,
    CONSTRAINT "organization_invitation_inviter_id_user_id_fk"
        FOREIGN KEY ("inviter_id") REFERENCES "user"("id")
        ON DELETE CASCADE,
    CONSTRAINT "organization_invitation_accepted_by_user_id_fk"
        FOREIGN KEY ("accepted_by") REFERENCES "user"("id")
        ON DELETE SET NULL,
    CONSTRAINT "organization_invitation_role_check"
        CHECK ("role" IN ('owner', 'admin', 'member', 'viewer')),
    CONSTRAINT "organization_invitation_status_check"
        CHECK ("status" IN ('pending', 'accepted', 'declined', 'revoked', 'expired'))
);

-- One PENDING invitation per (organization, email). Accepted, declined, revoked
-- and expired rows stay in the table as history. `status` is a column rather
-- than a timestamp derivation so accepting/declining is one conditional UPDATE.
CREATE UNIQUE INDEX IF NOT EXISTS "organization_invitation_pending_uidx"
    ON "organization_invitation" ("organization_id", "email")
    WHERE "status" = 'pending';

CREATE INDEX IF NOT EXISTS "organization_invitation_org_idx"
    ON "organization_invitation" ("organization_id");

CREATE INDEX IF NOT EXISTS "organization_invitation_email_idx"
    ON "organization_invitation" ("email");

CREATE INDEX IF NOT EXISTS "organization_invitation_expires_idx"
    ON "organization_invitation" ("expires_at");

CREATE TABLE IF NOT EXISTS "organization_role_binding" (
    "id" text PRIMARY KEY NOT NULL,
    "organization_id" text NOT NULL,
    "subject_type" text NOT NULL,
    "subject_id" text NOT NULL,
    "role" text NOT NULL,
    "scope_type" text DEFAULT 'organization' NOT NULL,
    "scope_id" text,
    "granted_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "organization_role_binding_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE CASCADE,
    CONSTRAINT "organization_role_binding_granted_by_user_id_fk"
        FOREIGN KEY ("granted_by") REFERENCES "user"("id")
        ON DELETE SET NULL,
    CONSTRAINT "organization_role_binding_subject_type_check"
        CHECK ("subject_type" IN ('user', 'group', 'service')),
    CONSTRAINT "organization_role_binding_role_check"
        CHECK ("role" IN ('owner', 'admin', 'member', 'viewer')),
    CONSTRAINT "organization_role_binding_scope_type_check"
        CHECK ("scope_type" IN ('organization', 'project', 'environment', 'service'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "organization_role_binding_subject_uidx"
    ON "organization_role_binding" (
        "organization_id", "subject_type", "subject_id", "role", "scope_type", "scope_id"
    );

CREATE INDEX IF NOT EXISTS "organization_role_binding_org_idx"
    ON "organization_role_binding" ("organization_id");

-- The active tenant a session acts in. A plain nullable column deliberately: a
-- session created before the column (or by a flow without a tenant choice) has
-- no active organization, and the Drizzle declaration has no reference to avoid
-- an import cycle with organization.ts. The FK lives here, SQL-only.
ALTER TABLE "session"
    ADD COLUMN IF NOT EXISTS "active_organization_id" text;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'session_active_organization_id_organization_id_fk'
    ) THEN
        ALTER TABLE "session"
            ADD CONSTRAINT "session_active_organization_id_organization_id_fk"
            FOREIGN KEY ("active_organization_id") REFERENCES "organization"("id")
            ON DELETE SET NULL;
    END IF;
END $$;

-- Stable default tenant. `ON CONFLICT (id)` keeps an operator's edits, and the
-- fixed id is what 0120/0121 backfill into every existing row.
INSERT INTO "organization" ("id", "name", "slug", "is_default")
VALUES ('00000000-0000-0000-0000-000000000001', 'Default', 'default', true)
ON CONFLICT ("id") DO NOTHING;

-- The runtime lookup for "which tenant is this install's default?". app_config
-- stores JSON, so `to_json(id)::text` produces the quoted JSON string.
INSERT INTO "app_config" ("key", "value", "description")
SELECT
    'tenant.default_organization_id',
    to_json(o."id")::text,
    'The organization legacy rows were backfilled into (B01 tenancy).'
FROM "organization" o
WHERE o."id" = '00000000-0000-0000-0000-000000000001'
ON CONFLICT ("key") DO NOTHING;
