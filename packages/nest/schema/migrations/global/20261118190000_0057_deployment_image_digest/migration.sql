-- DEPLOY-005: a deployment records the IMAGE DIGEST it ran, not only the mutable tag.
-- Additive; rows created before this stay NULL.
ALTER TABLE "deployments"
    ADD COLUMN IF NOT EXISTS "image_digest" text;
