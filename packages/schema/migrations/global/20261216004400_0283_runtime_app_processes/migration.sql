-- 0283_runtime_app_processes.sql
-- G04: runtime-app child processes and per-workload process policies.

CREATE TABLE IF NOT EXISTS "runtime_app_processes" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "environment" text,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "node_id" text NOT NULL,
    "name" text NOT NULL,
    "image" text NOT NULL,
    "image_digest" text NOT NULL,
    "command" jsonb NOT NULL,
    "spec" jsonb NOT NULL,
    "ownership_labels" jsonb NOT NULL,
    "status" text DEFAULT 'starting' NOT NULL,
    "container_id" text,
    "exit_code" integer,
    "restart_count" integer DEFAULT 0 NOT NULL,
    "pids_limit" integer NOT NULL,
    "memory_bytes" bigint NOT NULL,
    "nano_cpus" bigint NOT NULL,
    "disk_bytes" bigint NOT NULL,
    "log_config" jsonb NOT NULL,
    "last_error" text,
    "stopped_at" timestamp with time zone,
    "expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_processes_status_check"
        CHECK ("status" IN ('starting', 'running', 'stopped', 'failed')),
    CONSTRAINT "runtime_app_processes_pids_limit_check"
        CHECK ("pids_limit" > 0),
    CONSTRAINT "runtime_app_processes_memory_bytes_check"
        CHECK ("memory_bytes" > 0),
    CONSTRAINT "runtime_app_processes_nano_cpus_check"
        CHECK ("nano_cpus" > 0),
    CONSTRAINT "runtime_app_processes_disk_bytes_check"
        CHECK ("disk_bytes" > 0),
    CONSTRAINT "runtime_app_processes_name_check"
        CHECK (char_length("name") BETWEEN 1 AND 128)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_processes_workload_name_uidx"
    ON "runtime_app_processes" ("organization_id", "service_id", "deployment_id", "name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_processes_scope_status_idx"
    ON "runtime_app_processes" ("organization_id", "service_id", "deployment_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_processes_status_expires_idx"
    ON "runtime_app_processes" ("status", "expires_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_processes_container_idx"
    ON "runtime_app_processes" ("container_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "runtime_app_process_policies" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid,
    "environment_id" uuid,
    "service_id" uuid NOT NULL,
    "deployment_id" text NOT NULL,
    "workload_id" text NOT NULL,
    "max_children" integer DEFAULT 8 NOT NULL,
    "create_rate_limit_per_minute" integer DEFAULT 10 NOT NULL,
    "kill_switch" boolean DEFAULT false NOT NULL,
    "exec_enabled" boolean DEFAULT true NOT NULL,
    "exec_requires_approval" boolean DEFAULT false NOT NULL,
    "task_command_allowlist" jsonb,
    "max_cpu_nano" bigint DEFAULT 1000000000 NOT NULL,
    "max_memory_bytes" bigint DEFAULT 536870912 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "runtime_app_process_policies_limits_check"
        CHECK ("max_children" > 0 AND "create_rate_limit_per_minute" > 0),
    CONSTRAINT "runtime_app_process_policies_capacity_check"
        CHECK ("max_cpu_nano" > 0 AND "max_memory_bytes" > 0)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "runtime_app_process_policies_workload_uidx"
    ON "runtime_app_process_policies" ("organization_id", "service_id", "deployment_id", "workload_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runtime_app_process_policies_scope_idx"
    ON "runtime_app_process_policies" ("organization_id", "service_id", "deployment_id");
