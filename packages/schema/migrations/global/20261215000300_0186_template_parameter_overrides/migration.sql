-- 0186_template_parameter_overrides.sql
-- D03: redacted parameter provenance on template installations.
--
-- ── WHY A DEDICATED COLUMN, REDACTED BY CONSTRUCTION ───────────────────────
-- An install records WHICH marketplace parameters the caller overrode and
-- (for non-secret parameters) the values used, so provenance answers "what
-- did this install run with?" without a second copy of a credential. A
-- secret/generated parameter is stored as JSON null, never its value: the
-- writer builds the map from the parameter declarations, so a secret cannot
-- leak into this column even if the caller supplied one. The live value
-- itself stays only in the created service's environment.
--
-- Nullable with no backfill: installations before D03 carry no parameter
-- provenance (`envOverrideKeys` in metadata remains their record).

ALTER TABLE "template_installations"
    ADD COLUMN IF NOT EXISTS "parameter_overrides" jsonb;
