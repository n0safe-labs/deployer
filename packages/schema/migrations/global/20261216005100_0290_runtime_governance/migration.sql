-- 0290_runtime_governance.sql
-- G05 F3: runtime governance control plane.
--
-- Persists per-scope runtime quota policies, audit retention policies and the
-- metadata mirrors of node-local audit checkpoints and exports. The node's
-- SQLite chain remains authoritative for audit content; these global tables hold
-- policy, checkpoint metadata and export hashes (never export content).
--
-- IDEMPOTENCY: every object is created conditionally so a restored volume that
-- still has the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "runtime_quota_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "scope_kind" text NOT NULL,
    "scope_ref" text NOT NULL,
    "project_id" uuid,
    "environment_id" text,
    "service_id" text,
    "workload_id" text,
    "limits" jsonb NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_by" text,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_quota_policies_scope_kind_check"
        CHECK ("scope_kind" IN ('organization', 'project', 'environment', 'service', 'workload')),
    CONSTRAINT "runtime_quota_policies_revision_check"
        CHECK ("revision" >= 1),
    CONSTRAINT "runtime_quota_policies_limits_object_check"
        CHECK (jsonb_typeof("limits") = 'object'),
    CONSTRAINT "runtime_quota_policies_scope_check"
        CHECK (
            ("scope_kind" = 'organization'
                AND "project_id" IS NULL
                AND "environment_id" IS NULL
                AND "service_id" IS NULL
                AND "workload_id" IS NULL
                AND "scope_ref" = "organization_id")
            OR ("scope_kind" = 'project'
                AND "project_id" IS NOT NULL
                AND "environment_id" IS NULL
                AND "service_id" IS NULL
                AND "workload_id" IS NULL
                AND "scope_ref" = "project_id"::text)
            OR ("scope_kind" = 'environment'
                AND "project_id" IS NULL
                AND "environment_id" IS NOT NULL
                AND "service_id" IS NULL
                AND "workload_id" IS NULL
                AND "scope_ref" = "environment_id")
            OR ("scope_kind" = 'service'
                AND "project_id" IS NULL
                AND "environment_id" IS NULL
                AND "service_id" IS NOT NULL
                AND "workload_id" IS NULL
                AND "scope_ref" = "service_id")
            OR ("scope_kind" = 'workload'
                AND "project_id" IS NULL
                AND "environment_id" IS NULL
                AND "service_id" IS NULL
                AND "workload_id" IS NOT NULL
                AND "scope_ref" = "workload_id")
        ),
    CONSTRAINT "runtime_quota_policies_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_quota_policies_active_scope_uidx" ON "runtime_quota_policies" ("organization_id", "scope_kind", COALESCE("project_id"::text, ''), COALESCE("environment_id", ''), COALESCE("service_id", ''), COALESCE("workload_id", ''), COALESCE("scope_ref", '')) WHERE "enabled" = true;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_quota_policies_org_idx"
    ON "runtime_quota_policies" ("organization_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_audit_retention_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "node_id" text,
    "max_age_ms" bigint,
    "max_events" integer,
    "max_bytes" bigint,
    "enabled" boolean DEFAULT true NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_by" text,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_audit_retention_policies_revision_check"
        CHECK ("revision" >= 1),
    CONSTRAINT "runtime_audit_retention_policies_node_id_check"
        CHECK ("node_id" IS NULL OR char_length("node_id") > 0),
    CONSTRAINT "runtime_audit_retention_policies_limits_present_check"
        CHECK ("max_age_ms" IS NOT NULL OR "max_events" IS NOT NULL OR "max_bytes" IS NOT NULL),
    CONSTRAINT "runtime_audit_retention_policies_max_age_check"
        CHECK ("max_age_ms" IS NULL OR "max_age_ms" > 0),
    CONSTRAINT "runtime_audit_retention_policies_max_events_check"
        CHECK ("max_events" IS NULL OR "max_events" > 0),
    CONSTRAINT "runtime_audit_retention_policies_max_bytes_check"
        CHECK ("max_bytes" IS NULL OR "max_bytes" > 0)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_audit_retention_policies_active_scope_uidx"
    ON "runtime_audit_retention_policies" ("organization_id", COALESCE("node_id", ''))
    WHERE "enabled" = true;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_audit_retention_policies_org_idx"
    ON "runtime_audit_retention_policies" ("organization_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_audit_checkpoints" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "node_id" text NOT NULL,
    "checkpoint_id" integer NOT NULL,
    "head_seq" bigint NOT NULL,
    "head_hash" text NOT NULL,
    "digest" text NOT NULL,
    "actor" text,
    "created_at" timestamp with time zone NOT NULL,
    "mirrored_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_audit_checkpoints_checkpoint_id_check"
        CHECK ("checkpoint_id" >= 0),
    CONSTRAINT "runtime_audit_checkpoints_head_seq_check"
        CHECK ("head_seq" >= 0),
    CONSTRAINT "runtime_audit_checkpoints_head_hash_check"
        CHECK ("head_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "runtime_audit_checkpoints_digest_check"
        CHECK ("digest" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "runtime_audit_checkpoints_node_id_check"
        CHECK (char_length("node_id") > 0)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_audit_checkpoints_node_checkpoint_uidx"
    ON "runtime_audit_checkpoints" ("organization_id", "node_id", "checkpoint_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_audit_checkpoints_org_node_idx"
    ON "runtime_audit_checkpoints" ("organization_id", "node_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_audit_exports" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "node_id" text NOT NULL,
    "actor" text,
    "from_seq" bigint,
    "to_seq" bigint,
    "event_count" integer NOT NULL,
    "content_hash" text NOT NULL,
    "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_audit_exports_event_count_check"
        CHECK ("event_count" >= 0),
    CONSTRAINT "runtime_audit_exports_content_hash_check"
        CHECK ("content_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "runtime_audit_exports_range_check"
        CHECK (
            ("from_seq" IS NULL AND "to_seq" IS NULL)
            OR ("from_seq" IS NOT NULL AND "to_seq" IS NOT NULL AND "from_seq" >= 0 AND "to_seq" >= "from_seq")
        ),
    CONSTRAINT "runtime_audit_exports_metadata_object_check"
        CHECK (jsonb_typeof("metadata") = 'object'),
    CONSTRAINT "runtime_audit_exports_node_id_check"
        CHECK (char_length("node_id") > 0)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_audit_exports_org_node_created_idx"
    ON "runtime_audit_exports" ("organization_id", "node_id", "created_at" DESC);
--> statement-breakpoint
