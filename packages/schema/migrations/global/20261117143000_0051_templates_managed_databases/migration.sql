-- FEAT-001/FEAT-002: deployment templates + install provenance.
-- FEAT-006: managed databases (engine, volume, sealed credentials).
-- FEAT-012: backup schedules + executions (encrypted artifacts, retention).
CREATE TYPE "public"."template_kind" AS ENUM('provider', 'build', 'deploy', 'route', 'preview', 'dependency', 'app', 'database');
--> statement-breakpoint
CREATE TYPE "public"."template_scope" AS ENUM('global', 'provider', 'project', 'environment', 'run');
--> statement-breakpoint
CREATE TYPE "public"."template_status" AS ENUM('draft', 'active', 'deprecated', 'archived');
--> statement-breakpoint
CREATE TABLE "deployment_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"kind" "template_kind" NOT NULL,
	"scope" "template_scope" DEFAULT 'project' NOT NULL,
	"version" text DEFAULT '1.0.0' NOT NULL,
	"status" "template_status" DEFAULT 'draft' NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"metadata" jsonb,
	"config" jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "deployment_templates_key_version_uidx" ON "deployment_templates" USING btree ("key","version");
--> statement-breakpoint
CREATE TABLE "template_installations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL,
	"template_key" text NOT NULL,
	"template_version" text NOT NULL,
	"project_id" uuid NOT NULL,
	"environment_id" uuid,
	"service_id" uuid,
	"name" text NOT NULL,
	"status" text DEFAULT 'installed' NOT NULL,
	"deployment_id" uuid,
	"created_by" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "template_installations_project_service_uidx" ON "template_installations" USING btree ("project_id","service_id");
--> statement-breakpoint
ALTER TABLE "template_installations" ADD CONSTRAINT "template_installations_template_id_deployment_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."deployment_templates"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "template_catalogue_state" (
	"key" text PRIMARY KEY NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TYPE "public"."managed_database_engine" AS ENUM('postgres', 'mysql', 'mariadb', 'mongodb', 'redis');
--> statement-breakpoint
CREATE TYPE "public"."managed_database_status" AS ENUM('provisioning', 'running', 'stopped', 'failed', 'removing');
--> statement-breakpoint
CREATE TABLE "managed_databases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"name" text NOT NULL,
	"engine" "managed_database_engine" NOT NULL,
	"image" text NOT NULL,
	"port" integer NOT NULL,
	"database_name" text NOT NULL,
	"username" text NOT NULL,
	"password" text NOT NULL,
	"volume_name" text NOT NULL,
	"status" "managed_database_status" DEFAULT 'provisioning' NOT NULL,
	"public_port" integer,
	"public_port_expires_at" timestamp,
	"metadata" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "managed_databases_service_uidx" ON "managed_databases" USING btree ("service_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "managed_databases_volume_uidx" ON "managed_databases" USING btree ("volume_name");
--> statement-breakpoint
ALTER TABLE "managed_databases" ADD CONSTRAINT "managed_databases_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "managed_databases" ADD CONSTRAINT "managed_databases_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE TYPE "public"."backup_execution_status" AS ENUM('running', 'succeeded', 'failed');
--> statement-breakpoint
CREATE TABLE "database_backup_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"database_id" uuid NOT NULL,
	"cron" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"retention_count" integer DEFAULT 7 NOT NULL,
	"retention_days" integer DEFAULT 0 NOT NULL,
	"max_storage_bytes" bigint DEFAULT 0 NOT NULL,
	"destination" text DEFAULT 'local' NOT NULL,
	"last_run_at" timestamp,
	"next_run_at" timestamp,
	"created_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "database_backup_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"database_id" uuid NOT NULL,
	"schedule_id" uuid,
	"status" "backup_execution_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"finished_at" timestamp,
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"storage_key" text,
	"encryption" text DEFAULT 'aes-256-gcm' NOT NULL,
	"error" text,
	"pruned_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "database_backup_executions_schedule_started_uidx" ON "database_backup_executions" USING btree ("schedule_id","started_at");
--> statement-breakpoint
ALTER TABLE "database_backup_schedules" ADD CONSTRAINT "database_backup_schedules_database_id_managed_databases_id_fk" FOREIGN KEY ("database_id") REFERENCES "public"."managed_databases"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "database_backup_executions" ADD CONSTRAINT "database_backup_executions_database_id_managed_databases_id_fk" FOREIGN KEY ("database_id") REFERENCES "public"."managed_databases"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "database_backup_executions" ADD CONSTRAINT "database_backup_executions_schedule_id_database_backup_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."database_backup_schedules"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
