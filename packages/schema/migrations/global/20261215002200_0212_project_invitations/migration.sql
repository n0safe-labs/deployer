-- 0212_project_invitations.sql
-- E02: copy-link project invitations (migration 0212).
-- See packages/schema/src/global/project/invitation.ts, which declares the
-- same objects.
--
-- ── WHY ONLY THE TOKEN HASH IS STORED ───────────────────────────────────────
-- The raw invitation token crosses the wire exactly once, in the issued
-- response's `acceptPath`; a leaked row must not be a leaked credential.
-- Accepting the link creates the `project_collaborators` row — this table
-- is the pending offer, not the membership.
--
-- ── WHY `role <> 'owner'` ───────────────────────────────────────────────────
-- Ownership is a fact about the project row and moves only through a
-- transfer offer (0213). An invitation may grant any assignable role, never
-- ownership itself.
--
-- ── WHY THE PARTIAL UNIQUE INDEX ────────────────────────────────────────────
-- At most one PENDING invitation per (project, email). Accepted or revoked
-- rows leave the index, so the history of past invitations to the same
-- address is kept while a second live link cannot be minted.
--
-- ── TIMESTAMPS ──────────────────────────────────────────────────────────────
-- Plain `timestamp` (no time zone), matching the drizzle schema and the
-- neighbouring project tables (`projects`, `watch_subscriptions`).
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that kept
-- the DDL but lost the journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "project_invitation" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "project_id" uuid NOT NULL,
    "email" text NOT NULL,
    "role" "project_role" NOT NULL,
    "permissions" jsonb,
    "token_hash" text NOT NULL,
    "invited_by" text NOT NULL,
    "created_at" timestamp DEFAULT now() NOT NULL,
    "expires_at" timestamp NOT NULL,
    "accepted_at" timestamp,
    "accepted_by" text,
    "revoked_at" timestamp,
    "revoked_by" text,
    CONSTRAINT "project_invitation_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE,
    CONSTRAINT "project_invitation_invited_by_user_id_fk"
        FOREIGN KEY ("invited_by") REFERENCES "user"("id")
        ON DELETE RESTRICT,
    CONSTRAINT "project_invitation_accepted_by_user_id_fk"
        FOREIGN KEY ("accepted_by") REFERENCES "user"("id")
        ON DELETE SET NULL,
    CONSTRAINT "project_invitation_revoked_by_user_id_fk"
        FOREIGN KEY ("revoked_by") REFERENCES "user"("id")
        ON DELETE SET NULL,
    CONSTRAINT "project_invitation_token_hash_unique"
        UNIQUE ("token_hash"),
    CONSTRAINT "project_invitation_role_not_owner_check"
        CHECK ("role" <> 'owner'),
    CONSTRAINT "project_invitation_accepted_check"
        CHECK (
            ("accepted_at" IS NULL AND "accepted_by" IS NULL)
            OR ("accepted_at" IS NOT NULL AND "accepted_by" IS NOT NULL)
        ),
    CONSTRAINT "project_invitation_expires_after_created_check"
        CHECK ("expires_at" > "created_at")
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "project_invitation_project_idx"
    ON "project_invitation" ("project_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "project_invitation_email_idx"
    ON "project_invitation" ("email");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "project_invitation_expires_idx"
    ON "project_invitation" ("expires_at");
--> statement-breakpoint

-- One pending invitation per (project, email); history rows are exempt.
CREATE UNIQUE INDEX IF NOT EXISTS "project_invitation_pending_uidx"
    ON "project_invitation" ("project_id", "email")
    WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;
