-- 0259_saved_view_log_screens.sql
-- F07 feature 3: saved views for the logs and audit screens + explorer paging index.
--
-- ── WHY NO CHECK ON saved_views.screen ──────────────────────────────────────
-- The screen vocabulary moved from three to five (`services`, `releases`,
-- `incidents`, `logs`, `audit`) in the BFF contract. The existing
-- `saved_views_screen_check` intentionally remains a length bound: a row whose
-- screen leaves the registry must stay readable so the API can report it
-- stale (`stale=true`, every key in `staleKeys`), and a CHECK naming today's
-- screens would also block renaming/updating/deleting an existing stale row.
--
-- ── EXPLORER ORDERING INDEX ─────────────────────────────────────────────────
-- The explorer always filters by service ids (authorization boundary) with a
-- time window and pages newest-first by `(occurred_at DESC, id DESC)`. The
-- existing `(service_id, occurred_at)` index covers the range scan but not the
-- tie-broken keyset order; the composite below lets one service (or a small
-- `IN` list) satisfy both the predicate and the ORDER BY without a sort.
-- No pg_trgm extension is assumed; message search stays a plain ILIKE scan
-- within the service/time slice.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Created conditionally so a restored volume that kept the DDL but lost the
-- migration journal can re-run this safely.

CREATE INDEX IF NOT EXISTS "runtime_logs_service_occurred_id_idx"
    ON "runtime_logs" ("service_id", "occurred_at" DESC, "id" DESC);
