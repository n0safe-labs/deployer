-- 0296_sso_hardening.sql
-- SSO production hardening (`SEC-080`):
--   * sso_domain_verifications  DNS TXT proof of email-domain ownership before a provider may route it
--   * sso_config_state          monotonic provider catalogue revision bumped in the provider write transaction
--   * sso_provider_runtime_state what each auth runtime loaded / whether a restart is pending
-- Idempotent: IF NOT EXISTS for every table/index and ON CONFLICT DO NOTHING for the singleton seed row.

CREATE TABLE IF NOT EXISTS "sso_domain_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"domain" text NOT NULL,
	"provider_id" uuid,
	"verification_token" text NOT NULL,
	"record_name" text NOT NULL,
	"status" text NOT NULL DEFAULT 'pending',
	"attempts" integer NOT NULL DEFAULT 0,
	"last_error" text,
	"last_checked_at" timestamp,
	"verified_at" timestamp,
	"created_by" text,
	"created_at" timestamp NOT NULL DEFAULT now(),
	"updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sso_domain_verifications_domain_idx" ON "sso_domain_verifications" ("domain");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sso_domain_verifications_provider_idx" ON "sso_domain_verifications" ("provider_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sso_domain_verifications_status_idx" ON "sso_domain_verifications" ("status");
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "sso_domain_verifications" ADD CONSTRAINT "sso_domain_verifications_provider_id_sso_providers_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "sso_providers"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "sso_domain_verifications" ADD CONSTRAINT "sso_domain_verifications_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "user"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "sso_config_state" (
	"id" text PRIMARY KEY DEFAULT 'platform',
	"revision" bigint NOT NULL DEFAULT 0,
	"updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO "sso_config_state" ("id", "revision") VALUES ('platform', 0) ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "sso_provider_runtime_state" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"runtime_id" text NOT NULL,
	"service" text NOT NULL,
	"node_id" text,
	"loaded_revision" bigint NOT NULL DEFAULT 0,
	"loaded_provider_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
	"status" text NOT NULL DEFAULT 'pending_restart',
	"last_error" text,
	"loaded_at" timestamp,
	"updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sso_provider_runtime_state_runtime_id_idx" ON "sso_provider_runtime_state" ("runtime_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sso_provider_runtime_state_status_idx" ON "sso_provider_runtime_state" ("status");
