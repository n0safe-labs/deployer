-- 0308_preview_protection_bindings.sql
-- G09 feature 1: persisted preview protection bindings (auth provider + Traefik
-- route middleware), explicit secret classification/inheritance on preview secret
-- bindings, and the applied middleware/router refs recorded on access states.
--
-- IDEMPOTENCY: columns and tables are created conditionally so a restored volume
-- that still has the DDL but lost the migration journal can re-run this safely.

ALTER TABLE "preview_access_states"
    ADD COLUMN IF NOT EXISTS "auth_provider_ref" text;
--> statement-breakpoint

ALTER TABLE "preview_access_states"
    ADD COLUMN IF NOT EXISTS "middleware_ref" text;
--> statement-breakpoint

ALTER TABLE "preview_access_states"
    ADD COLUMN IF NOT EXISTS "router_ref" text;
--> statement-breakpoint

ALTER TABLE "preview_secret_bindings"
    ADD COLUMN IF NOT EXISTS "classification" text DEFAULT 'secret' NOT NULL;
--> statement-breakpoint

ALTER TABLE "preview_secret_bindings"
    ADD COLUMN IF NOT EXISTS "inherit_from_baseline" boolean DEFAULT false NOT NULL;
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'preview_secret_bindings_classification_check'
          AND conrelid = 'public."preview_secret_bindings"'::regclass
    ) THEN
        ALTER TABLE "preview_secret_bindings"
            ADD CONSTRAINT "preview_secret_bindings_classification_check"
            CHECK ("classification" IN ('secret', 'non-secret', 'sealed'));
    END IF;
END
$$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "preview_protection_bindings" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "service_id" uuid NOT NULL,
    "project_id" uuid NOT NULL,
    "mode" text NOT NULL,
    "auth_provider_ref" text,
    "middleware_definition_id" uuid,
    "middleware_name" text NOT NULL,
    "router_name" text NOT NULL,
    "token_hash" text,
    "token_status" text DEFAULT 'active' NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "created_by" text NOT NULL,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "preview_protection_bindings_service_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "preview_protection_bindings_project_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "preview_protection_bindings_middleware_definition_id_fk"
        FOREIGN KEY ("middleware_definition_id") REFERENCES "middleware_definitions"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "preview_protection_bindings_mode_check"
        CHECK ("mode" IN ('sign-in', 'token')),
    CONSTRAINT "preview_protection_bindings_token_status_check"
        CHECK ("token_status" IN ('active', 'revoked'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "preview_protection_bindings_service_mode_uidx"
    ON "preview_protection_bindings" ("service_id", "mode");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "preview_protection_bindings_project_service_idx"
    ON "preview_protection_bindings" ("project_id", "service_id");
