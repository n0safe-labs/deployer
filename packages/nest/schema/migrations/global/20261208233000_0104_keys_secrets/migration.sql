-- 0104_keys_secrets.sql
-- AUTH-021 / SEC-016 / SEC-017: key scoping + rotation, app-secret generations,
-- and the secret-scan findings ledger.
--
-- API keys: a key can now be labelled with the project/environment it is for and
-- rotated with a dual-key overlap. The old key's `expires_at` is capped to
-- `rotation_ends_at`, so Better Auth's own expiry check enforces the window.
-- Revocation is soft: `enabled = false` and `revoked_at` set, so the row remains
-- for the audit trail.
ALTER TABLE "apikey" ADD COLUMN "scope_type" text NOT NULL DEFAULT 'platform';--> statement-breakpoint
ALTER TABLE "apikey" ADD COLUMN "scope_id" text;--> statement-breakpoint
ALTER TABLE "apikey" ADD COLUMN "scope_project_id" text;--> statement-breakpoint
ALTER TABLE "apikey" ADD COLUMN "rotated_from_id" text;--> statement-breakpoint
ALTER TABLE "apikey" ADD COLUMN "rotated_to_id" text;--> statement-breakpoint
ALTER TABLE "apikey" ADD COLUMN "rotation_ends_at" timestamp;--> statement-breakpoint
ALTER TABLE "apikey" ADD COLUMN "revoked_at" timestamp;--> statement-breakpoint
CREATE INDEX "apikey_scope_idx" ON "apikey" ("scope_type","scope_id");--> statement-breakpoint

-- App secrets: each row keeps its active generation and, after a rotation, the
-- previous one until the next successful deployment retires it. Both values are
-- text because the schema codec seals them, exactly like `value`.
ALTER TABLE "environment_variables" ADD COLUMN "secret_version" integer NOT NULL DEFAULT 1;--> statement-breakpoint
ALTER TABLE "environment_variables" ADD COLUMN "previous_value" text;--> statement-breakpoint
ALTER TABLE "environment_variables" ADD COLUMN "previous_version" integer;--> statement-breakpoint
ALTER TABLE "environment_variables" ADD COLUMN "rotated_at" timestamp;--> statement-breakpoint

-- Secret-scan ledger. `preview` and `fingerprint` are the only forms of the
-- match that are stored; the credential itself is never written here. The
-- deployment id is intentionally not a foreign key (the runtime schema imports
-- this one, and a back-reference would make the schema graph cyclic).
CREATE TABLE "secret_scan_findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"environment_id" uuid NOT NULL,
	"service_id" uuid,
	"variable_id" uuid,
	"deployment_id" uuid,
	"key" text,
	"provider" text NOT NULL,
	"confidence" text NOT NULL,
	"preview" text NOT NULL,
	"fingerprint" text NOT NULL,
	"policy" text NOT NULL,
	"source" text NOT NULL,
	"detected_at" timestamp NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX "secret_scan_findings_environment_detected_idx" ON "secret_scan_findings" ("environment_id","detected_at");--> statement-breakpoint
CREATE INDEX "secret_scan_findings_variable_idx" ON "secret_scan_findings" ("variable_id");--> statement-breakpoint
ALTER TABLE "secret_scan_findings" ADD CONSTRAINT "secret_scan_findings_environment_id_environments_id_fkey" FOREIGN KEY ("environment_id") REFERENCES "environments"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "secret_scan_findings" ADD CONSTRAINT "secret_scan_findings_service_id_services_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "secret_scan_findings" ADD CONSTRAINT "secret_scan_findings_variable_id_environment_variables_id_fkey" FOREIGN KEY ("variable_id") REFERENCES "environment_variables"("id") ON DELETE CASCADE;
