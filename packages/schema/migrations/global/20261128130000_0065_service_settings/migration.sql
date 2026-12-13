-- A service's own settings, one sparse row per key (docs/architecture/24-extensibility-program.md
-- §24.7.2 D1). A service value cannot live in `group_settings`: its `group_id` is a foreign key to
-- `groups`, so the Settings tab's service rows failed at the constraint and reverted silently.
-- `env_kind` scopes an override to one environment kind; null applies to every environment.

CREATE TABLE IF NOT EXISTS "service_settings" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "service_id" uuid NOT NULL REFERENCES "services"("id") ON DELETE CASCADE,
    "key" text NOT NULL,
    "env_kind" text,
    "value" jsonb NOT NULL,
    "version" integer NOT NULL DEFAULT 0,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "service_settings_service_idx" ON "service_settings" ("service_id");
CREATE UNIQUE INDEX IF NOT EXISTS "service_settings_scope_idx"
    ON "service_settings" ("service_id", "key", coalesce("env_kind", '*'));
