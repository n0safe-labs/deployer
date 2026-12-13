-- 0148_user_locale_preferences.sql
-- B10: per-user locale preference. One row per account, keyed by the Better Auth
-- user id, so the console reads and writes the caller's own language and the row
-- dies with the account.
--
-- ── WHY THE LOCALE IS TEXT + CHECK ──────────────────────────────────────────
-- The supported set (`en`, `de`) is a product list shared with the contract and
-- the BFF validation. A CHECK, not an enum: adding a locale is a normal migration,
-- and a value the contract does not name still cannot land in the table.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has the
-- DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "user_locale_preferences" (
    "user_id" text PRIMARY KEY NOT NULL,
    "locale" text NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "user_locale_preferences_user_id_user_id_fk"
        FOREIGN KEY ("user_id") REFERENCES "user"("id")
        ON DELETE CASCADE,
    CONSTRAINT "user_locale_preferences_locale_check"
        CHECK ("locale" IN ('en', 'de'))
);
