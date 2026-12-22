-- 0325_runtime_app_process_hardening.sql
-- H02: per-workload process hardening policy.

CREATE TABLE IF NOT EXISTS "runtime_app_process_hardening_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "run_as_uid" integer DEFAULT 1000 NOT NULL,
    "run_as_gid" integer DEFAULT 1000 NOT NULL,
    "privileged" boolean DEFAULT false NOT NULL,
    "capabilities_drop" jsonb DEFAULT '["ALL"]'::jsonb NOT NULL,
    "capabilities_add" jsonb DEFAULT '[]'::jsonb NOT NULL,
    "readonly_rootfs" boolean DEFAULT true NOT NULL,
    "no_new_privileges" boolean DEFAULT true NOT NULL,
    "seccomp_profile" text DEFAULT 'RuntimeDefault' NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_process_hardening_policies_ids_check"
        CHECK ("run_as_uid" > 0 AND "run_as_gid" > 0),
    CONSTRAINT "runtime_app_process_hardening_policies_non_privileged_check"
        CHECK ("privileged" = false),
    CONSTRAINT "runtime_app_process_hardening_policies_capabilities_drop_check"
        CHECK (jsonb_typeof("capabilities_drop") = 'array' AND jsonb_array_length("capabilities_drop") > 0 AND "capabilities_drop" @> '["ALL"]'::jsonb),
    CONSTRAINT "runtime_app_process_hardening_policies_capabilities_add_check"
        CHECK (jsonb_typeof("capabilities_add") = 'array' AND jsonb_array_length("capabilities_add") = 0),
    CONSTRAINT "runtime_app_process_hardening_policies_readonly_rootfs_check"
        CHECK ("readonly_rootfs" = true),
    CONSTRAINT "runtime_app_process_hardening_policies_no_new_privileges_check"
        CHECK ("no_new_privileges" = true),
    CONSTRAINT "runtime_app_process_hardening_policies_seccomp_profile_check"
        CHECK ("seccomp_profile" IN ('RuntimeDefault')),
    CONSTRAINT "runtime_app_process_hardening_policies_revision_check"
        CHECK ("revision" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_process_hardening_policies_workload_uidx"
    ON "runtime_app_process_hardening_policies" ("organization_id", "service_id", "deployment_id", "workload_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_process_hardening_policies_scope_idx"
    ON "runtime_app_process_hardening_policies" ("organization_id", "service_id", "deployment_id");
