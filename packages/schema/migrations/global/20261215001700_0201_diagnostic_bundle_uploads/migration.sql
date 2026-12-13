-- 0201_diagnostic_bundle_uploads.sql
-- D08: the ledger of upload attempts for support diagnostic bundles.
--
-- ── WHY A LEDGER BESIDE THE BUNDLE'S UPLOAD COLUMNS ─────────────────────────
-- `diagnostic_bundles.upload_*` answers "where did it last go". This table
-- answers "what was tried, in what order, by whom, and what happened" —
-- including an attempt refused because the destination was never configured,
-- which produced no delivery anywhere else to remember it by. A later
-- successful attempt must not erase the earlier failure from the record.
--
-- ── WHY THE CASCADE ─────────────────────────────────────────────────────────
-- Deleting a bundle deletes its attempts with it: an attempt without its
-- bundle is not a record anyone can act on, and a retained attempt would
-- keep a `support_reference` conversation alive after the bundle it names
-- is gone.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has
-- the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "diagnostic_bundle_uploads" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "bundle_id" uuid NOT NULL,
    "destination" text NOT NULL,
    "status" text NOT NULL,
    "detail" text,
    "actor_id" text NOT NULL,
    "attempted_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "diagnostic_bundle_uploads_bundle_id_fk"
        FOREIGN KEY ("bundle_id") REFERENCES "diagnostic_bundles"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION
);
