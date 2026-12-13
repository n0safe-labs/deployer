-- 0185_template_marketplace_verifications.sql
-- D03: one row per verification run against one exact template row + version.
--
-- ── WHY A TABLE AND NOT A FLAG ON THE TEMPLATE ROW ─────────────────────────
-- The marketplace badge is "the LATEST run for this exact version": a later
-- failed run must revoke an earlier pass without rewriting history, and the
-- evidence (assertions, resources, failures) is the audit trail of that run.
-- Overwriting a flag on `deployment_templates` would lose both.
--
-- Evidence is the install-shape record: assertions over the parsed config,
-- parameters, compatibility and derived resources. It contains no secret
-- values by construction (generated secrets are named, never valued).
--
-- Idempotent: `IF NOT EXISTS` throughout, following the 0178 style, so a
-- restore that already carries the table keeps its rows.

CREATE TABLE IF NOT EXISTS "template_verifications" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "template_id" uuid NOT NULL REFERENCES "deployment_templates"("id") ON DELETE CASCADE,
    "template_key" text NOT NULL,
    "version" text NOT NULL,
    "status" text NOT NULL,
    "evidence" jsonb NOT NULL,
    "checked_by" text,
    "checked_at" timestamp DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "template_verifications_template_checked_idx"
    ON "template_verifications" ("template_id", "checked_at");

CREATE INDEX IF NOT EXISTS "template_verifications_key_version_idx"
    ON "template_verifications" ("template_key", "version");
