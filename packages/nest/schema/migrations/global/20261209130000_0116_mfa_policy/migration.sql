-- 0116_mfa_policy.sql
-- C06: the organisation's sign-in factor policy (AUTH-064).
--
-- One row. `roles` empty means every platform role; `projects` empty means every project. A passkey satisfies every
-- value of `factor`; a TOTP code never satisfies `passkey`. The reader (loadRoleCatalogue) installs this beside the
-- role snapshot, so a requirement is never enforced against a role the catalogue no longer has.

CREATE TABLE IF NOT EXISTS "auth_mfa_policy" (
    "id" text PRIMARY KEY NOT NULL DEFAULT 'platform',
    "enabled" boolean NOT NULL DEFAULT false,
    "factor" text NOT NULL DEFAULT 'either',
    "roles" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "projects" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "updated_by" text,
    "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT "auth_mfa_policy_factor_check"
        CHECK ("factor" IN ('totp', 'passkey', 'either'))
);
--> statement-breakpoint

-- Seed the disabled singleton so a read never has to invent a row, and a first save is an update of a known key.
INSERT INTO "auth_mfa_policy" ("id")
VALUES ('platform')
ON CONFLICT ("id") DO NOTHING;
