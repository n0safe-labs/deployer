-- 0162_build_artifacts_log_chunks.sql
-- C05: the artifact record of one build attempt and the bounded build log.
--
-- `build_artifacts` is one row per attempt (unique `attempt_id`): the image,
-- the digest with its honest `digest_state`, and the SBOM/provenance evidence.
-- A missing digest is `missing` + a typed reason, never a guessed tag; a
-- missing SBOM is `unavailable` + the exact manual `syft` command.
--
-- `build_log_chunks` stores captured output in bounded batches. `seq` is the
-- first line's monotonic sequence, which is the resume cursor the live feed
-- and the history read share.
--
-- Idempotent like 0161; a restored volume can re-run this.

CREATE TABLE IF NOT EXISTS "build_artifacts" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "attempt_id" uuid NOT NULL,
    "deployment_id" uuid,
    "service_id" uuid,
    "project_id" uuid,
    "image" text NOT NULL,
    "digest" text,
    "digest_state" text NOT NULL,
    "digest_failure_reason" text,
    "sbom_status" text NOT NULL,
    "sbom_format" text,
    "sbom_generator" text,
    "sbom_package_count" integer,
    "sbom_document_sha256" text,
    "sbom_reason" text,
    "sbom_manual_command" text,
    "sbom_document" jsonb,
    "provenance_status" text NOT NULL,
    "provenance_predicate_type" text,
    "provenance_document_sha256" text,
    "provenance_builder" text,
    "provenance_reason" text,
    "provenance_manual_command" text,
    "provenance_document" jsonb,
    "signature_status" text DEFAULT 'skipped' NOT NULL,
    "signature_detail" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'build_artifacts_attempt_id_build_attempts_id_fk'
    ) THEN
        ALTER TABLE "build_artifacts"
            ADD CONSTRAINT "build_artifacts_attempt_id_build_attempts_id_fk"
            FOREIGN KEY ("attempt_id") REFERENCES "build_attempts"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
END
$$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "build_log_chunks" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "attempt_id" uuid NOT NULL,
    "seq" integer NOT NULL,
    "lines" jsonb NOT NULL,
    "bytes" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'build_log_chunks_attempt_id_build_attempts_id_fk'
    ) THEN
        ALTER TABLE "build_log_chunks"
            ADD CONSTRAINT "build_log_chunks_attempt_id_build_attempts_id_fk"
            FOREIGN KEY ("attempt_id") REFERENCES "build_attempts"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
END
$$;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "build_artifacts_attempt_uidx"
    ON "build_artifacts" USING btree ("attempt_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "build_artifacts_project_created_idx"
    ON "build_artifacts" USING btree ("project_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "build_artifacts_service_created_idx"
    ON "build_artifacts" USING btree ("service_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "build_artifacts_digest_idx"
    ON "build_artifacts" USING btree ("digest");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "build_log_chunks_attempt_seq_uidx"
    ON "build_log_chunks" USING btree ("attempt_id", "seq");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "build_log_chunks_attempt_seq_idx"
    ON "build_log_chunks" USING btree ("attempt_id", "seq");
