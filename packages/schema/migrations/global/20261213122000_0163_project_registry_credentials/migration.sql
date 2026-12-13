-- 0163_project_registry_credentials.sql
-- C05 — per-project registry push/pull credentials.
--
-- `registries` (CLUSTER-050) is the platform credential: one per host, shared by
-- every tenant. A project that pushes to its own registry namespace needs its own
-- token, scoped to the project. This table is that store.
--
-- The password is sealed by the `encryptedText` column codec at write time; the
-- stored text is the `enc:v1:` envelope, never the plaintext. Nothing in this
-- migration reads or rewrites the values.
--
-- `(project_id, host)` is unique so an image reference resolves to exactly one
-- credential. The host is normalized by the service (lower-case, no scheme or
-- trailing slash, Docker Hub aliases → `docker.io`).
--
-- IDEMPOTENCY: every object is created conditionally, so a restored volume that
-- kept the DDL but lost the journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "project_registry_credentials" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "project_id" uuid NOT NULL,
    "name" text NOT NULL,
    "host" text NOT NULL,
    "username" text NOT NULL,
    "password" text NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "last_used_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'project_registry_credentials_project_id_projects_id_fk'
    ) THEN
        ALTER TABLE "project_registry_credentials"
            ADD CONSTRAINT "project_registry_credentials_project_id_projects_id_fk"
            FOREIGN KEY ("project_id") REFERENCES "projects"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
END
$$;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "project_registry_credentials_project_host_unique"
    ON "project_registry_credentials" USING btree ("project_id", "host");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "project_registry_credentials_project_created_idx"
    ON "project_registry_credentials" USING btree ("project_id", "created_at");
