-- 0252_preview_scoped_resources.sql
-- F05: preview-scoped secret bindings and dependency bindings.
-- See packages/schema/src/global/platform/preview-environment.ts
-- (`previewSecretBindings` and `previewDependencyBindings`).
--
-- ── SECRET BINDINGS ────────────────────────────────────────────────────────
-- Per service + key: a literal (encrypted at rest via the schema codec), an
-- environment-variable reference, or a named platform secret. A key is a valid
-- environment-variable identifier.
--
-- ── DEPENDENCY BINDINGS ────────────────────────────────────────────────────
-- Per service + dependency key: the preview mode, seed strategy, optional
-- external URL and the link values injected into the preview workload.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Conditional DDL (`IF NOT EXISTS`) in the 0165 style, safe to re-run.

CREATE TABLE IF NOT EXISTS "preview_secret_bindings" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "service_id" uuid NOT NULL,
    "project_id" uuid NOT NULL,
    "key" text NOT NULL,
    "source" text NOT NULL,
    "value" text,
    "secret_ref" text,
    "required" boolean DEFAULT true NOT NULL,
    "created_by" text NOT NULL,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "preview_secret_bindings_service_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "preview_secret_bindings_project_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "preview_secret_bindings_source_check"
        CHECK ("source" IN ('literal', 'environment-variable', 'platform-secret')),
    CONSTRAINT "preview_secret_bindings_key_check"
        CHECK ("key" ~ '^[A-Za-z_][A-Za-z0-9_]*$')
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "preview_secret_bindings_service_key_uidx"
    ON "preview_secret_bindings" ("service_id", "key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "preview_secret_bindings_project_service_idx"
    ON "preview_secret_bindings" ("project_id", "service_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "preview_dependency_bindings" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "service_id" uuid NOT NULL,
    "project_id" uuid NOT NULL,
    "dependency_key" text NOT NULL,
    "dependency_service_id" uuid,
    "mode" text DEFAULT 'shared' NOT NULL,
    "seed" text DEFAULT 'none' NOT NULL,
    "external_url" text,
    "link_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_by" text NOT NULL,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "preview_dependency_bindings_service_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "preview_dependency_bindings_project_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "preview_dependency_bindings_mode_check"
        CHECK ("mode" IN ('shared', 'staging', 'isolated', 'ephemeral', 'external')),
    CONSTRAINT "preview_dependency_bindings_seed_check"
        CHECK ("seed" IN ('none', 'schema', 'latest-backup'))
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "preview_dependency_bindings_service_key_uidx"
    ON "preview_dependency_bindings" ("service_id", "dependency_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "preview_dependency_bindings_project_service_idx"
    ON "preview_dependency_bindings" ("project_id", "service_id");
