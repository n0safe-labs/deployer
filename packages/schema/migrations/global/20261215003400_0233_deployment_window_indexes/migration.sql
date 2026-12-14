-- 0233_deployment_window_indexes.sql
-- E09: the release chart's rollback lane (`GET /deployments/window-summary`).
-- See apps/api/tier/runtime/src/modules/deployment/repositories/deployment-window.repository.ts.
--
-- ── WHY THIS INDEX ──────────────────────────────────────────────────────────
-- The window summary reads `deployment_rollbacks` by `created_at` twice: one
-- `GROUP BY` over a range, and one `ORDER BY created_at DESC LIMIT markerLimit`.
-- The rollback table declares only its primary key and the two foreign keys —
-- Postgres does not index a foreign key by itself — so both reads sorted the
-- whole table before answering. `deployments` already carries
-- `deployments_created_idx`.
--
-- Nothing else changes: no column, no constraint, no table. The index is the
-- only shape this migration adds.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- `IF NOT EXISTS`, so a re-run converges on the same definition.

CREATE INDEX IF NOT EXISTS "deployment_rollbacks_created_at_idx"
    ON "deployment_rollbacks" ("created_at");
