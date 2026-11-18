-- W1-19: invalidation for credentials minted before scopes/ceilings and hashed invite tokens existed.
--
-- 1. Legacy API keys were minted while `enableSessionForAPIKeys` was true: each one resolved to the owner's FULL session.
--    They carry no metadata and therefore no credential role, so the new key resolver refuses them. Disable them
--    explicitly instead of leaving a row that looks active but authenticates nowhere. Owners must reissue a scoped key
--    (Settings → Account → Security → API keys); the old value cannot be scoped retroactively because only its digest is
--    stored.
--
-- 2. `platform_invite` held RAW invitation tokens and re-served them from `/invite/list`. The plugin is no longer
--    registered and the web uses the identity ledger (`invitations`, `token_hash`). Spend every unspent legacy row so a
--    link already in someone's inbox cannot be redeemed by a stale client; the person must be re-invited.

UPDATE "apikey"
SET "enabled" = false,
    "updated_at" = now()
WHERE "metadata" IS NULL;

UPDATE "platform_invite"
SET "used_at" = COALESCE("used_at", now())
WHERE "used_at" IS NULL;
