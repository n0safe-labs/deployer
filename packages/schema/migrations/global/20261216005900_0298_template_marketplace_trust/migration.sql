-- 0298_template_marketplace_trust.sql
-- G07 feature 5: deploy-smoke verification evidence, persisted registry
-- sources/events and service rollout attempts.
--
-- WHY separate registry tables from deployment_templates.metadata.registry:
-- imported template rows are catalogue data, while a source's URL, trust,
-- public key, sync state and audit trail are operator configuration that must
-- be queried and updated without rewriting template rows.
--
-- WHY rollout rows carry provenance but never config values:
-- digests and ids prove what changed without persisting environment variables
-- or generated secrets a second time.

ALTER TABLE "template_verifications"
    ADD COLUMN IF NOT EXISTS "mode" text DEFAULT 'install-shape' NOT NULL;
--> statement-breakpoint
ALTER TABLE "template_verifications"
    ADD COLUMN IF NOT EXISTS "deployment_id" uuid;
--> statement-breakpoint
ALTER TABLE "template_verifications"
    ADD COLUMN IF NOT EXISTS "smoke_service_id" uuid;
--> statement-breakpoint
ALTER TABLE "template_verifications"
    ADD COLUMN IF NOT EXISTS "dependency" text;
--> statement-breakpoint
ALTER TABLE "template_verifications"
    ADD COLUMN IF NOT EXISTS "finished_at" timestamp with time zone;
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'template_verifications_mode_check'
    ) THEN
        ALTER TABLE "template_verifications"
            ADD CONSTRAINT "template_verifications_mode_check"
            CHECK ("mode" IN ('install-shape', 'deploy-smoke'));
    END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'template_verifications_status_check'
    ) THEN
        ALTER TABLE "template_verifications"
            ADD CONSTRAINT "template_verifications_status_check"
            CHECK ("status" IN ('passed', 'failed', 'refused'));
    END IF;
END $$;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "template_verifications_mode_status_idx"
    ON "template_verifications" ("mode", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "template_registry_sources" (
    "id" text PRIMARY KEY NOT NULL,
    "name" text NOT NULL,
    "url" text,
    "trust" text DEFAULT 'trusted' NOT NULL,
    "public_key" text,
    "key_fingerprint" text,
    "last_synced_at" timestamp with time zone,
    "last_sync_status" text,
    "last_sync_error" text,
    "created_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "template_registry_sources_trust_check"
        CHECK ("trust" IN ('trusted', 'untrusted')),
    CONSTRAINT "template_registry_sources_last_sync_status_check"
        CHECK ("last_sync_status" IS NULL OR "last_sync_status" IN ('succeeded', 'failed', 'refused'))
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "template_registry_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "source_id" text NOT NULL,
    "action" text NOT NULL,
    "status" text NOT NULL,
    "manifest_digest" text,
    "signature_status" text,
    "signer" text,
    "error" text,
    "evidence" jsonb,
    "actor" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "template_registry_events_source_id_fk"
        FOREIGN KEY ("source_id") REFERENCES "template_registry_sources"("id")
        ON DELETE CASCADE,
    CONSTRAINT "template_registry_events_action_check"
        CHECK ("action" IN ('sync', 'publish', 'verify')),
    CONSTRAINT "template_registry_events_status_check"
        CHECK ("status" IN ('succeeded', 'failed', 'refused')),
    CONSTRAINT "template_registry_events_signature_status_check"
        CHECK ("signature_status" IS NULL OR "signature_status" IN ('valid', 'invalid', 'missing', 'unavailable'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "template_registry_events_source_created_idx"
    ON "template_registry_events" ("source_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "template_registry_events_action_status_idx"
    ON "template_registry_events" ("action", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "template_rollouts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "installation_id" uuid NOT NULL,
    "template_id" uuid NOT NULL,
    "project_id" uuid NOT NULL,
    "service_id" uuid,
    "from_version" text NOT NULL,
    "to_version" text NOT NULL,
    "transform_ids" jsonb NOT NULL,
    "mode" text NOT NULL,
    "state" text NOT NULL,
    "deployment_id" uuid,
    "provenance" jsonb NOT NULL,
    "error" text,
    "requested_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    "applied_at" timestamp with time zone,
    CONSTRAINT "template_rollouts_installation_id_fk"
        FOREIGN KEY ("installation_id") REFERENCES "template_installations"("id")
        ON DELETE CASCADE,
    CONSTRAINT "template_rollouts_mode_check"
        CHECK ("mode" IN ('record-only', 'apply-service')),
    CONSTRAINT "template_rollouts_state_check"
        CHECK ("state" IN ('config-pending', 'applied', 'failed', 'refused')),
    CONSTRAINT "template_rollouts_transform_ids_array_check"
        CHECK (jsonb_typeof("transform_ids") = 'array')
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "template_rollouts_installation_created_idx"
    ON "template_rollouts" ("installation_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "template_rollouts_project_created_idx"
    ON "template_rollouts" ("project_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "template_rollouts_state_idx"
    ON "template_rollouts" ("state");
