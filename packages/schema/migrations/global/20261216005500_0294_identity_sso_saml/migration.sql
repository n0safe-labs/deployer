-- 0294_identity_sso_saml.sql
-- SAML 2.0 SSO provider support (`SEC-080`):
--   * widens sso_providers.kind with `saml` (vocabulary is text, no CHECK)
--   * client_id/client_secret_sealed become nullable because SAML providers do not use OAuth client credentials
--   * IdP metadata / signing certificate / SP / request-signing / requirement flags
-- Idempotent: safe to re-run after a partial migration.

ALTER TABLE "sso_providers" ALTER COLUMN "client_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "sso_providers" ALTER COLUMN "client_secret_sealed" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "metadata_url" text;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "idp_entity_id" text;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "idp_sso_url" text;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "idp_slo_url" text;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "idp_certificate_pem" text;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "idp_certificates" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "sp_entity_id" text;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "name_id_format" text NOT NULL DEFAULT 'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress';
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "attribute_mapping" jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "sign_requests" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "sp_private_key_sealed" text;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "want_assertions_signed" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE "sso_providers" ADD COLUMN IF NOT EXISTS "want_response_signed" boolean NOT NULL DEFAULT false;
