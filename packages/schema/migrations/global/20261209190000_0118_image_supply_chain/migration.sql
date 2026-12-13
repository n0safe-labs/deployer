-- 0118_image_supply_chain.sql
-- C10: persist the SBOM and cosign verdict for every built image, so the evidence
-- survives deployment-row pruning and a dry-run can show what was verified.
CREATE TYPE "docker_image_sbom_status" AS ENUM ('generated', 'failed', 'skipped');
CREATE TYPE "docker_image_cosign_status" AS ENUM ('verified', 'failed', 'unavailable', 'skipped');

CREATE TABLE IF NOT EXISTS "docker_image_sboms" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "deployment_id" uuid,
    "service_id" uuid,
    "image" text NOT NULL,
    "digest" text NOT NULL,
    "format" text DEFAULT 'spdx-json' NOT NULL,
    "document" jsonb NOT NULL,
    "document_sha256" text NOT NULL,
    "generator" text NOT NULL,
    "package_count" integer DEFAULT 0 NOT NULL,
    "sbom_status" "docker_image_sbom_status" DEFAULT 'generated' NOT NULL,
    "sbom_path" text,
    "sbom_reason" text,
    "cosign_status" "docker_image_cosign_status" DEFAULT 'skipped' NOT NULL,
    "cosign_signature" "docker_image_cosign_status" DEFAULT 'skipped' NOT NULL,
    "cosign_attestation" "docker_image_cosign_status" DEFAULT 'skipped' NOT NULL,
    "cosign_detail" text,
    "verified_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "docker_image_sboms_image_digest_format_uidx"
    ON "docker_image_sboms" ("image", "digest", "format");
CREATE INDEX IF NOT EXISTS "docker_image_sboms_deployment_idx"
    ON "docker_image_sboms" ("deployment_id");
CREATE INDEX IF NOT EXISTS "docker_image_sboms_service_idx"
    ON "docker_image_sboms" ("service_id");
CREATE INDEX IF NOT EXISTS "docker_image_sboms_verified_idx"
    ON "docker_image_sboms" ("verified_at");
