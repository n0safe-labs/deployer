-- Narrowing: a group restricts the choices below it for a setting (docs/architecture/drafts/01-inheritance-and-narrowing.md).
-- An allow is its own row, separate from the value a level may also set, so a level can narrow without
-- choosing a value. `allow` is {"kind":"values","values":[...]} or {"kind":"range","min"?,"max"?}.
-- Restrictions intersect down the tree and only ever narrow; a violation always blocks deploys.
CREATE TABLE IF NOT EXISTS "group_setting_allows" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "group_id" uuid NOT NULL REFERENCES "groups"("id") ON DELETE CASCADE,
    "key" text NOT NULL,
    "env_kind" text,
    "allow" jsonb NOT NULL,
    "created_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "group_setting_allows_group_idx" ON "group_setting_allows" ("group_id");
CREATE UNIQUE INDEX IF NOT EXISTS "group_setting_allows_scope_idx"
    ON "group_setting_allows" ("group_id", "key", coalesce("env_kind", '*'));
