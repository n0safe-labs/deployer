-- DEPLOY-081: a per-service deploy hook (a tokenised URL a CI job POSTs to).
-- Only the token's SHA-256 is stored — the raw token is returned once at
-- creation/rotation — and revoking sets all three columns back to NULL.
-- Additive; existing services have no hook.
ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "deploy_hook_token_hash" text;

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "deploy_hook_token_prefix" text;

ALTER TABLE "services"
    ADD COLUMN IF NOT EXISTS "deploy_hook_rotated_at" timestamp;
