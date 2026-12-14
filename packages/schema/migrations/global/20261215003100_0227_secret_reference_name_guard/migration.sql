-- 0227_secret_reference_name_guard.sql
-- E07: secret references in environment variables.
-- See packages/schema/src/global/project/secret-reference.ts (`secretReferences`).
--
-- ── THE NAME GUARD ───────────────────────────────────────────────────────────
-- A fixed (non-dynamic) service variable may hold exactly `${{secrets.NAME}}`
-- as its whole value, naming one project-scoped `secret_references` row. The
-- NAME grammar is the declarative registry's own pattern
-- (`declarativeSecretNamePattern` in
-- packages/contracts/project/modules/declarative/schemas.ts):
--
--     /^[a-z0-9][a-z0-9._-]{0,63}$/
--
-- The contract already refuses any other name on write; this constraint makes
-- the database enforce the same rule, so a binding no reference could legally
-- name (wrong case, illegal character, over-long) can never be stored — not
-- by a future write path, and not by a hand-written row. Adding the
-- constraint validates existing rows: any legacy binding outside the pattern
-- fails the migration loudly instead of silently never resolving.
--
-- Nothing else changes: no new column, no index. The registry lookup the
-- deploy-time resolver runs is by (project_id, name), already covered by
-- `secret_references_project_name_uidx`.
--
-- ── IDEMPOTENCY ──────────────────────────────────────────────────────────────
-- The constraint is guarded by name, so a re-run converges on the same
-- definition instead of erroring on a duplicate.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'secret_references_name_check'
    ) THEN
        ALTER TABLE "secret_references"
            ADD CONSTRAINT "secret_references_name_check"
            CHECK ("name" ~ '^[a-z0-9][a-z0-9._-]{0,63}$');
    END IF;
END
$$;
