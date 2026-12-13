-- 0103_identity_sso_scim.sql
-- Enterprise identity (SEC-080, SEC-081, AUTH-015):
--   * sso_providers        OIDC/OAuth providers, client secrets sealed at rest
--   * scim_tokens          hashed bearer tokens for the SCIM 2.0 endpoints
--   * scim_users/groups    the IdP's provisioning ledger and group → grant bridge
--   * auth_email_outbox    transactional auth mail, retried with a delivery ledger
--
-- Every vocabulary column is text with the allowed values documented in the Drizzle schema; this migration does not add
-- CHECKs, so widening a vocabulary needs no DDL. `external_id` uniqueness relies on Postgres' nulls-are-distinct rule:
-- many SCIM users may omit it, one may not duplicate it.

CREATE TABLE "sso_providers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"provider_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL DEFAULT 'oidc',
	"discovery_url" text,
	"authorization_url" text,
	"token_url" text,
	"user_info_url" text,
	"client_id" text NOT NULL,
	"client_secret_sealed" text NOT NULL,
	"scopes" jsonb NOT NULL DEFAULT '["openid","email","profile"]'::jsonb,
	"email_domains" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"group_claim" text NOT NULL DEFAULT 'groups',
	"role_mappings" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"default_role" text,
	"jit_provisioning" boolean NOT NULL DEFAULT true,
	"enabled" boolean NOT NULL DEFAULT true,
	"created_by" text,
	"created_at" timestamp NOT NULL DEFAULT now(),
	"updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX "sso_providers_provider_id_idx" ON "sso_providers" ("provider_id");--> statement-breakpoint
CREATE INDEX "sso_providers_enabled_idx" ON "sso_providers" ("enabled");--> statement-breakpoint
ALTER TABLE "sso_providers" ADD CONSTRAINT "sso_providers_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint

CREATE TABLE "scim_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" text,
	"last_used_at" timestamp,
	"revoked_at" timestamp,
	"created_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX "scim_tokens_hash_idx" ON "scim_tokens" ("token_hash");--> statement-breakpoint
ALTER TABLE "scim_tokens" ADD CONSTRAINT "scim_tokens_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;--> statement-breakpoint

CREATE TABLE "scim_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" text NOT NULL,
	"external_id" text,
	"user_name" text NOT NULL,
	"active" boolean NOT NULL DEFAULT true,
	"created_at" timestamp NOT NULL DEFAULT now(),
	"updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX "scim_users_user_id_idx" ON "scim_users" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "scim_users_external_id_idx" ON "scim_users" ("external_id");--> statement-breakpoint
CREATE INDEX "scim_users_user_name_idx" ON "scim_users" ("user_name");--> statement-breakpoint
ALTER TABLE "scim_users" ADD CONSTRAINT "scim_users_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint

CREATE TABLE "scim_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"display_name" text NOT NULL,
	"external_id" text,
	"role" text,
	"members" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"created_at" timestamp NOT NULL DEFAULT now(),
	"updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "scim_groups_display_name_idx" ON "scim_groups" ("display_name");--> statement-breakpoint
CREATE UNIQUE INDEX "scim_groups_external_id_idx" ON "scim_groups" ("external_id");--> statement-breakpoint

CREATE TABLE "auth_email_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"kind" text NOT NULL,
	"template" text NOT NULL,
	"recipient" text NOT NULL,
	"subject" text NOT NULL,
	"body_text" text NOT NULL,
	"body_html" text NOT NULL,
	"payload" jsonb,
	"status" text NOT NULL DEFAULT 'pending',
	"attempts" integer NOT NULL DEFAULT 0,
	"next_attempt_at" timestamp NOT NULL DEFAULT now(),
	"last_error" text,
	"sent_at" timestamp,
	"dedupe_key" text,
	"created_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX "auth_email_outbox_dedupe_idx" ON "auth_email_outbox" ("dedupe_key");--> statement-breakpoint
CREATE INDEX "auth_email_outbox_pending_idx" ON "auth_email_outbox" ("status","next_attempt_at");--> statement-breakpoint

CREATE TABLE "auth_email_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"outbox_id" uuid NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"attempted_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "auth_email_deliveries_outbox_idx" ON "auth_email_deliveries" ("outbox_id","attempted_at");--> statement-breakpoint
ALTER TABLE "auth_email_deliveries" ADD CONSTRAINT "auth_email_deliveries_outbox_id_auth_email_outbox_id_fkey" FOREIGN KEY ("outbox_id") REFERENCES "auth_email_outbox"("id") ON DELETE CASCADE;
