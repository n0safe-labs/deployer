-- 0362_registry_mutations.sql
-- H09 feature 5: external registry tag/manifest mutation ledger and protected-tag policies.
--
-- Idempotent on purpose: a restored volume that kept the DDL but lost the migration
-- journal re-runs every statement safely. No plaintext credential is stored here:
-- registry passwords/tokens live only in the encrypted `registries.password` column
-- and are resolved at call time; operation detail/error are bounded and redacted by
-- the service before insert/update.

CREATE TABLE IF NOT EXISTS "registry_mutation_operations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "registry_id" uuid NOT NULL,
    "host" text NOT NULL,
    "repository" text NOT NULL,
    "source_reference" text,
    "tag" text,
    "digest" text,
    "resolved_digest" text,
    "media_type" text,
    "schema_media_type" text,
    "action" text NOT NULL,
    "target_host" text,
    "target_registry_id" uuid,
    "target_repository" text,
    "target_tag" text,
    "target_reference" text,
    "status" text DEFAULT 'pending' NOT NULL,
    "idempotency_key" text NOT NULL,
    "request_hash" text NOT NULL,
    "actor_id" text NOT NULL,
    "dependency" text,
    "refusal_code" text,
    "detail" text,
    "error" text,
    "retry_after_seconds" integer,
    "referrers_checked" boolean DEFAULT false NOT NULL,
    "has_referrers" boolean DEFAULT false NOT NULL,
    "immutable" boolean DEFAULT false NOT NULL,
    "protected" boolean DEFAULT false NOT NULL,
    "started_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "registry_mutation_operations_action_check" CHECK ("action" IN ('delete_tag', 'delete_manifest', 'retag', 'copy')),
    CONSTRAINT "registry_mutation_operations_status_check" CHECK ("status" IN ('pending', 'succeeded', 'failed', 'refused', 'partial')),
    CONSTRAINT "registry_mutation_operations_organization_id_check" CHECK (char_length("organization_id") BETWEEN 1 AND 64),
    CONSTRAINT "registry_mutation_operations_host_check" CHECK (char_length("host") BETWEEN 1 AND 255),
    CONSTRAINT "registry_mutation_operations_repository_check" CHECK (char_length("repository") BETWEEN 1 AND 1000),
    CONSTRAINT "registry_mutation_operations_target_host_check" CHECK ("target_host" IS NULL OR char_length("target_host") BETWEEN 1 AND 255),
    CONSTRAINT "registry_mutation_operations_target_repository_check" CHECK ("target_repository" IS NULL OR char_length("target_repository") BETWEEN 1 AND 1000),
    CONSTRAINT "registry_mutation_operations_tag_check" CHECK ("tag" IS NULL OR char_length("tag") BETWEEN 1 AND 256),
    CONSTRAINT "registry_mutation_operations_target_tag_check" CHECK ("target_tag" IS NULL OR char_length("target_tag") BETWEEN 1 AND 256),
    CONSTRAINT "registry_mutation_operations_digest_check" CHECK ("digest" IS NULL OR char_length("digest") BETWEEN 1 AND 200),
    CONSTRAINT "registry_mutation_operations_resolved_digest_check" CHECK ("resolved_digest" IS NULL OR char_length("resolved_digest") BETWEEN 1 AND 200),
    CONSTRAINT "registry_mutation_operations_media_type_check" CHECK ("media_type" IS NULL OR char_length("media_type") BETWEEN 1 AND 255),
    CONSTRAINT "registry_mutation_operations_schema_media_type_check" CHECK ("schema_media_type" IS NULL OR char_length("schema_media_type") BETWEEN 1 AND 255),
    CONSTRAINT "registry_mutation_operations_idempotency_key_check" CHECK (char_length("idempotency_key") BETWEEN 1 AND 200),
    CONSTRAINT "registry_mutation_operations_request_hash_check" CHECK ("request_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "registry_mutation_operations_actor_id_check" CHECK (char_length("actor_id") BETWEEN 1 AND 200),
    CONSTRAINT "registry_mutation_operations_dependency_check" CHECK ("dependency" IS NULL OR char_length("dependency") BETWEEN 1 AND 200),
    CONSTRAINT "registry_mutation_operations_refusal_code_check" CHECK ("refusal_code" IS NULL OR char_length("refusal_code") BETWEEN 1 AND 120),
    CONSTRAINT "registry_mutation_operations_detail_check" CHECK ("detail" IS NULL OR char_length("detail") <= 2048),
    CONSTRAINT "registry_mutation_operations_error_check" CHECK ("error" IS NULL OR char_length("error") <= 2048),
    CONSTRAINT "registry_mutation_operations_retry_after_seconds_check" CHECK ("retry_after_seconds" IS NULL OR ("retry_after_seconds" >= 0 AND "retry_after_seconds" <= 86400)),
    CONSTRAINT "registry_mutation_operations_referrers_flag_check" CHECK (NOT "has_referrers" OR "referrers_checked"),
    CONSTRAINT "registry_mutation_operations_finished_check" CHECK (
        ("status" = 'pending' AND "finished_at" IS NULL)
        OR ("status" <> 'pending' AND "finished_at" IS NOT NULL)
    )
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "registry_mutation_operations_idempotency_uidx"
    ON "registry_mutation_operations" ("organization_id", "registry_id", "action", "idempotency_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "registry_mutation_operations_registry_repository_created_idx"
    ON "registry_mutation_operations" ("organization_id", "registry_id", "repository", "created_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "registry_mutation_operations_status_created_idx"
    ON "registry_mutation_operations" ("organization_id", "status", "created_at" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "registry_mutation_operations_org_created_idx"
    ON "registry_mutation_operations" ("organization_id", "created_at" DESC);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "registry_tag_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "registry_id" uuid NOT NULL,
    "repository_pattern" text NOT NULL,
    "protected_tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "prevent_delete" boolean DEFAULT true NOT NULL,
    "prevent_overwrite" boolean DEFAULT true NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "created_by" text NOT NULL,
    "updated_by" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "registry_tag_policies_organization_id_check" CHECK (char_length("organization_id") BETWEEN 1 AND 64),
    CONSTRAINT "registry_tag_policies_repository_pattern_check" CHECK (char_length("repository_pattern") BETWEEN 1 AND 1000),
    CONSTRAINT "registry_tag_policies_protected_tags_array_check" CHECK (jsonb_typeof("protected_tags") = 'array'),
    CONSTRAINT "registry_tag_policies_protected_tags_length_check" CHECK (jsonb_array_length("protected_tags") BETWEEN 1 AND 200),
    CONSTRAINT "registry_tag_policies_created_by_check" CHECK (char_length("created_by") BETWEEN 1 AND 200),
    CONSTRAINT "registry_tag_policies_updated_by_check" CHECK (char_length("updated_by") BETWEEN 1 AND 200)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "registry_tag_policies_org_registry_pattern_uidx"
    ON "registry_tag_policies" ("organization_id", "registry_id", "repository_pattern");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "registry_tag_policies_org_registry_idx"
    ON "registry_tag_policies" ("organization_id", "registry_id");
