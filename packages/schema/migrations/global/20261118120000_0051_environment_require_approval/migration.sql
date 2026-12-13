-- 0051_environment_require_approval
--
-- ── WHY THE COLUMN MOVES ───────────────────────────────────────────────────
-- `deployment.repository.findEnvironmentById` read `environments.securitySettings`
-- and mapped its `requireApproval` onto the deploy target. That column never
-- existed on `environments`: it exists on `environment_templates`
-- (`environment_templates.security_settings`). The read was therefore always
-- `undefined`, so `deployment.service.triggerDeployment` only ever required an
-- approval for the legacy `production` NAME, never for an environment that
-- states the rule for itself.
--
-- The product model is "the environment carries its own rules": a deploy names an
-- environment, not a template, and `environments.rules` already holds the other
-- per-environment rules. So the gate belongs on `environments` as a first-class
-- boolean rather than behind a template join that is optional (`template_id` is
-- nullable and `ON DELETE SET NULL`).
--
-- ── BACKFILL ───────────────────────────────────────────────────────────────
-- Environments that were created FROM a template which required approval keep
-- that protection instead of silently losing it. The cast is guarded: a legacy
-- template whose `security_settings->>'requireApproval'` is anything but the
-- literal `true` yields false.

ALTER TABLE "environments"
    ADD COLUMN "require_approval" boolean DEFAULT false NOT NULL;
--> statement-breakpoint

UPDATE "environments" AS e
SET "require_approval" = TRUE
WHERE EXISTS (
    SELECT 1
    FROM "environment_templates" AS t
    WHERE t."id" = e."template_id"
      AND (t."security_settings" ->> 'requireApproval') = 'true'
);
--> statement-breakpoint

-- One value per key per environment. The table had no uniqueness, so a second upsert
-- of `DATABASE_URL` would silently create a second row and resolution would depend on
-- read order. It had no writer (no contract), so there are no duplicates to reconcile.
CREATE UNIQUE INDEX "environment_variables_environment_id_key_unique"
    ON "environment_variables" USING btree ("environment_id", "key");
