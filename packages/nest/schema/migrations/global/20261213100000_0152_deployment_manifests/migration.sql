-- 0152_deployment_manifests.sql
-- C02: the sealed release manifest, one row per deployment attempt (DEPLOY-003/005/006).
--
-- ── WHY A SECOND TABLE ─────────────────────────────────────────────────────
-- `deployments.release_manifest` is the attempt's working copy: a build merges the
-- artifact (image + digest) into it after the push. This row is the verified record
-- created in the SAME transaction as the deployment INSERT. It pins the body, a
-- SHA-256 of that body, and the columns a replay, rollback, GC or audit reads without
-- trusting the mutable JSON. A merge re-seals both in one transaction, so they can
-- never disagree unless something wrote around the repository.
--
-- ── NO SECRET VALUES ───────────────────────────────────────────────────────
-- The body already stores environment entries as `{ ref, hash }`. The extracted
-- columns are configuration identities (plan/config/image hashes), never values.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Conditional DDL in the 0148/0151 style, safe to re-run on a restored volume.

CREATE TABLE IF NOT EXISTS "deployment_manifests" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "deployment_id" uuid NOT NULL UNIQUE,
    "organization_id" text NOT NULL,
    "service_id" uuid NOT NULL,
    "environment" text NOT NULL,
    "environment_id" uuid,
    "schema_version" integer DEFAULT 1 NOT NULL,
    "integrity_hash" text NOT NULL,
    "plan_hash" text,
    "config_hash" text,
    "source_type" text NOT NULL,
    "source_ref" text,
    "image_ref" text,
    "image_digest" text,
    "scan_verdict" text,
    "actor_user_id" text,
    "actor_system" text,
    "runner_options" jsonb,
    "manifest" jsonb NOT NULL,
    "sealed_at" timestamp with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "deployment_manifests_deployment_id_fk"
        FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "deployment_manifests_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id")
        ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "deployment_manifests_service_id_fk"
        FOREIGN KEY ("service_id") REFERENCES "services"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "deployment_manifests_environment_id_fk"
        FOREIGN KEY ("environment_id") REFERENCES "environments"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "deployment_manifests_actor_user_id_fk"
        FOREIGN KEY ("actor_user_id") REFERENCES "user"("id")
        ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "deployment_manifests_scan_verdict_check"
        CHECK ("scan_verdict" IS NULL OR "scan_verdict" IN ('passed', 'blocked', 'warning', 'disabled', 'error', 'unknown')),
    CONSTRAINT "deployment_manifests_schema_version_check"
        CHECK ("schema_version" > 0)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "deployment_manifests_service_created_idx"
    ON "deployment_manifests" ("service_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "deployment_manifests_image_digest_idx"
    ON "deployment_manifests" ("image_digest");
