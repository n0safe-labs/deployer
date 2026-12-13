-- 0200_diagnostic_bundles.sql
-- D08: the support diagnostic bundles the BFF collects and seals.
--
-- ── WHY THE MANIFEST AND SECTION SUMMARIES ARE COLUMNS ──────────────────────
-- The list screen must answer "what is this bundle, what did it capture, and
-- where did it go" without opening the archive — and must still answer for a
-- `failed` bundle that never produced one. `manifest` and `sections` are
-- therefore stored as collected, beside the archive rather than only inside
-- it; the jsonb columns are the index, the `bytea` archive is the payload.
--
-- ── WHY `support_reference` IS UNIQUE (SEE 0202) ────────────────────────────
-- The reference is the human handle an operator quotes to support. A second
-- row under the same reference would make that conversation ambiguous, so a
-- unique index rejects it instead of the screen guessing which bundle was
-- meant.
--
-- ── WHAT NEVER APPEARS HERE ─────────────────────────────────────────────────
-- `error` and `upload_detail` are safe sentences for a screen. Configuration
-- secrets are redacted at collection time, and destination credentials stay
-- in the environment: a queryable bundle row is the wrong place for either.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has
-- the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "diagnostic_bundles" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "support_reference" text NOT NULL,
    "schema_version" integer NOT NULL DEFAULT 1,
    "status" text NOT NULL,
    "created_by" text NOT NULL,
    "created_by_label" text,
    "manifest" jsonb NOT NULL,
    "sections" jsonb NOT NULL,
    "archive" bytea,
    "archive_filename" text,
    "content_type" text NOT NULL DEFAULT 'application/gzip',
    "size_bytes" bigint,
    "sha256" text,
    "upload_destination" text NOT NULL DEFAULT 'none',
    "upload_status" text NOT NULL DEFAULT 'not_attempted',
    "upload_detail" text,
    "uploaded_at" timestamp with time zone,
    "error" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "diagnostic_bundles_schema_version_check"
        CHECK ("schema_version" >= 1),
    CONSTRAINT "diagnostic_bundles_status_check"
        CHECK ("status" IN ('ready', 'failed')),
    CONSTRAINT "diagnostic_bundles_upload_status_check"
        CHECK ("upload_status" IN ('not_attempted', 'uploaded', 'not_configured', 'failed'))
);
