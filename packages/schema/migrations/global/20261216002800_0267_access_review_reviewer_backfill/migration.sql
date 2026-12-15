-- 0267_access_review_reviewer_backfill.sql
-- F10: legacy campaigns with no reviewers are backfilled to their creator.
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Decisions, completion, retry and cancel are now gated to the campaign's
-- `reviewer_user_ids`. Campaigns composed before the strict create rule could
-- have an empty list (the old contract defaulted it to `[]`), which would make
-- them undecidable forever. The creator is the honest reviewer of record for
-- such a legacy campaign; new campaigns must name at least one reviewer.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Only empty arrays with a non-empty creator are touched; once backfilled the
-- row no longer matches, and a re-run changes nothing.

UPDATE "access_review_campaign"
SET "reviewer_user_ids" = jsonb_build_array("created_by")
WHERE ("reviewer_user_ids" IS NULL OR "reviewer_user_ids" = '[]'::jsonb)
  AND "created_by" IS NOT NULL
  AND btrim("created_by") <> '';
