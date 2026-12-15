-- 0250_image_scan_lifecycle.sql
-- F04: image-scan lifecycle policy and history-prune support.
-- See packages/schema/src/global/runtime/docker-security-scan.ts
-- (`dockerImageScanPolicies` and the history identifier/created index).
--
-- ── POLICY ROW ──────────────────────────────────────────────────────────────
-- One row (`id = 'fleet'`) holds rescan enablement, scan max age and history
-- retention. It is written by the BFF and read by the runtime; no row means the
-- code defaults (rescan on, 168h max age, 30-day retention, 50 entries/image).
-- No foreign key on purpose: the row is standalone fleet configuration.
--
-- ── HISTORY PRUNE INDEX ─────────────────────────────────────────────────────
-- The history prune deletes expired rows by `created_at` per image identifier
-- and keeps only the newest N per image; the composite index covers both the
-- retention cutoff and the per-identifier newest-first ranking.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- `IF NOT EXISTS` on the table and index, so a re-run converges on the same
-- definition.

CREATE TABLE IF NOT EXISTS "docker_image_scan_policies" (
    "id"                            text PRIMARY KEY NOT NULL,
    "rescan_enabled"                boolean DEFAULT true NOT NULL,
    "rescan_max_age_hours"          integer DEFAULT 168 NOT NULL,
    "history_retention_days"        integer DEFAULT 30 NOT NULL,
    "history_max_entries_per_image" integer DEFAULT 50 NOT NULL,
    "updated_by"                    text,
    "updated_at"                    timestamp with time zone DEFAULT now() NOT NULL,
    "created_at"                    timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "docker_image_security_scan_history_identifier_created_idx"
    ON "docker_image_security_scan_history" ("image_identifier_normalized", "created_at");
