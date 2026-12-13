-- PROJ-034: preview-scoped environment variables.
-- `preview_value` is the override a preview deployment receives instead of
-- `value` (sealed by the encryptedText codec, like `value`), and `is_preview`
-- marks a row that only previews may receive. Additive: existing rows keep
-- their value and stay visible to every environment.
ALTER TABLE "environment_variables"
    ADD COLUMN IF NOT EXISTS "preview_value" text;

ALTER TABLE "environment_variables"
    ADD COLUMN IF NOT EXISTS "is_preview" boolean NOT NULL DEFAULT false;
