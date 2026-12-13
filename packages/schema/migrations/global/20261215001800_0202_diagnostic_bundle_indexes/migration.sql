-- 0202_diagnostic_bundle_indexes.sql
-- D08: the diagnostic-bundle read indexes and the support-reference uniqueness.
--
-- `diagnostic_bundles_support_reference_uidx` is the uniqueness the bundle
-- screen relies on: one operator-facing reference names exactly one bundle.
-- `diagnostic_bundles_created_idx` serves the newest-first list (and its
-- `id` tiebreak keeps that order stable within one timestamp).
-- `diagnostic_bundles_created_by_idx` serves "bundles this actor collected".
-- `diagnostic_bundle_uploads_bundle_attempted_idx` serves one bundle's
-- attempt history, newest first, without scanning other bundles' attempts.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every index is created conditionally, so a restored volume can re-run this
-- safely, like the table migrations before it.

CREATE UNIQUE INDEX IF NOT EXISTS "diagnostic_bundles_support_reference_uidx"
    ON "diagnostic_bundles" USING btree ("support_reference");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "diagnostic_bundles_created_idx"
    ON "diagnostic_bundles" USING btree ("created_at" DESC, "id" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "diagnostic_bundles_created_by_idx"
    ON "diagnostic_bundles" USING btree ("created_by");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "diagnostic_bundle_uploads_bundle_attempted_idx"
    ON "diagnostic_bundle_uploads" USING btree ("bundle_id", "attempted_at" DESC);
