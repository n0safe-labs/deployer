-- Baseline of the runtime service's OWN database (database-per-service).
-- Generated from the real global schema, restricted to tables owned by runtime.
-- Cross-database references are removed; infrastructure tables follow.

CREATE OR REPLACE FUNCTION stamp_deployment_organization_id()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    parent_organization_id text;
BEGIN
    SELECT s."organization_id" INTO parent_organization_id
    FROM "services" s
    WHERE s."id" = NEW."service_id";

    IF parent_organization_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW."organization_id" IS NOT NULL
       AND NEW."organization_id" <> parent_organization_id THEN
        RAISE EXCEPTION
            'cross-tenant move refused: deployments.organization_id % does not match services.organization_id % for service %',
            NEW."organization_id", parent_organization_id, NEW."service_id";
    END IF;

    NEW."organization_id" := parent_organization_id;
    RETURN NEW;
END;
$function$
;

--> statement-breakpoint

CREATE TYPE "analytics_report_config_schedule" AS ENUM ('none', 'daily', 'weekly', 'monthly');

--> statement-breakpoint

CREATE TYPE "analytics_report_format" AS ENUM ('json', 'pdf', 'csv');

--> statement-breakpoint

CREATE TYPE "analytics_report_status" AS ENUM ('pending', 'generating', 'completed', 'failed');

--> statement-breakpoint

CREATE TYPE "app_job_status" AS ENUM ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'expired');

--> statement-breakpoint

CREATE TYPE "backup_execution_status" AS ENUM ('running', 'succeeded', 'failed');

--> statement-breakpoint

CREATE TYPE "bucket_credential_origin" AS ENUM ('minio-sts', 'operator');

--> statement-breakpoint

CREATE TYPE "bucket_credential_status" AS ENUM ('active', 'revoked', 'expired');

--> statement-breakpoint

CREATE TYPE "bucket_policy_status" AS ENUM ('pending', 'applied', 'failed', 'removed');

--> statement-breakpoint

CREATE TYPE "bucket_visibility" AS ENUM ('private', 'public-read');

--> statement-breakpoint

CREATE TYPE "build_attempt_state" AS ENUM ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'unavailable');

--> statement-breakpoint

CREATE TYPE "cache_strategy" AS ENUM ('strict', 'loose');

--> statement-breakpoint

CREATE TYPE "cluster_admission_request_status" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

--> statement-breakpoint

CREATE TYPE "cluster_allocation_mode" AS ENUM ('dedicated_full', 'dedicated_slice', 'shared_slice');

--> statement-breakpoint

CREATE TYPE "cluster_join_grant_status" AS ENUM ('issued', 'used', 'expired', 'revoked');

--> statement-breakpoint

CREATE TYPE "cluster_node_status" AS ENUM ('active', 'suspect', 'draining', 'revoked');

--> statement-breakpoint

CREATE TYPE "cluster_signing_key_status" AS ENUM ('active', 'previous', 'revoked');

--> statement-breakpoint

CREATE TYPE "config_revision_operation" AS ENUM ('apply', 'rollback');

--> statement-breakpoint

CREATE TYPE "config_revision_resource_type" AS ENUM ('project', 'service', 'environment');

--> statement-breakpoint

CREATE TYPE "config_revision_source" AS ENUM ('git', 'dashboard');

--> statement-breakpoint

CREATE TYPE "database_operation_kind" AS ENUM ('create', 'resize', 'upgrade_engine', 'backup', 'restore', 'rotate_credentials', 'delete');

--> statement-breakpoint

CREATE TYPE "database_operation_status" AS ENUM ('pending', 'running', 'succeeded', 'failed', 'refused');

--> statement-breakpoint

CREATE TYPE "deployment_approval_status" AS ENUM ('pending', 'approved', 'rejected', 'expired');

--> statement-breakpoint

CREATE TYPE "deployment_approval_vote_decision" AS ENUM ('approved', 'rejected', 'break_glass');

--> statement-breakpoint

CREATE TYPE "deployment_dead_letter_reason" AS ENUM ('max_attempts_exceeded', 'non_retryable_error', 'manual_dead_letter', 'expired', 'poison_payload');

--> statement-breakpoint

CREATE TYPE "deployment_job_status" AS ENUM ('queued', 'claimed', 'running', 'succeeded', 'failed', 'cancelled', 'expired');

--> statement-breakpoint

CREATE TYPE "deployment_phase" AS ENUM ('queued', 'pulling_source', 'building', 'copying_files', 'creating_symlinks', 'updating_routes', 'health_check', 'active', 'failed');

--> statement-breakpoint

CREATE TYPE "deployment_queue_job_status" AS ENUM ('queued', 'claimed', 'running', 'succeeded', 'failed', 'cancelled');

--> statement-breakpoint

CREATE TYPE "deployment_queue_job_type" AS ENUM ('deploy', 'rollback', 'retry', 'reconcile', 'cleanup');

--> statement-breakpoint

CREATE TYPE "deployment_rule_trigger" AS ENUM ('push', 'pull_request', 'tag', 'release', 'manual');

--> statement-breakpoint

CREATE TYPE "deployment_status" AS ENUM ('pending', 'awaiting_approval', 'queued', 'building', 'deploying', 'success', 'failed', 'cancelled');

--> statement-breakpoint

CREATE TYPE "deployment_strategy" AS ENUM ('standard', 'blue-green', 'canary', 'rolling', 'custom');

--> statement-breakpoint

CREATE TYPE "docker_image_cosign_status" AS ENUM ('verified', 'failed', 'unavailable', 'skipped');

--> statement-breakpoint

CREATE TYPE "docker_image_lifecycle_state" AS ENUM ('alive', 'deleted');

--> statement-breakpoint

CREATE TYPE "docker_image_sbom_status" AS ENUM ('generated', 'failed', 'skipped');

--> statement-breakpoint

CREATE TYPE "docker_image_security_scan_status" AS ENUM ('completed', 'error');

--> statement-breakpoint

CREATE TYPE "docker_runtime_activity_category" AS ENUM ('image-scanning', 'runtime-event');

--> statement-breakpoint

CREATE TYPE "docker_runtime_activity_severity" AS ENUM ('info', 'warning', 'error');

--> statement-breakpoint

CREATE TYPE "docker_runtime_activity_status" AS ENUM ('queued', 'running', 'completed', 'error', 'info');

--> statement-breakpoint

CREATE TYPE "environment_kind" AS ENUM ('stable', 'preview', 'ephemeral');

--> statement-breakpoint

CREATE TYPE "environment_status" AS ENUM ('healthy', 'updating', 'error', 'pending', 'inactive');

--> statement-breakpoint

CREATE TYPE "environment_type" AS ENUM ('production', 'staging', 'preview', 'development');

--> statement-breakpoint

CREATE TYPE "local_job_state" AS ENUM ('queued', 'running', 'succeeded', 'failed', 'cancelled');

--> statement-breakpoint

CREATE TYPE "local_outbox_state" AS ENUM ('pending', 'dispatching', 'sent', 'failed', 'dead_letter');

--> statement-breakpoint

CREATE TYPE "log_drain_delivery_status" AS ENUM ('retrying', 'delivered', 'failed', 'dead-letter');

--> statement-breakpoint

CREATE TYPE "log_drain_kind" AS ENUM ('webhook', 'loki', 'otlp');

--> statement-breakpoint

CREATE TYPE "log_level" AS ENUM ('info', 'warn', 'error', 'debug');

--> statement-breakpoint

CREATE TYPE "managed_database_engine" AS ENUM ('postgres', 'mysql', 'mariadb', 'mongodb', 'redis');

--> statement-breakpoint

CREATE TYPE "managed_database_status" AS ENUM ('provisioning', 'running', 'stopped', 'failed', 'removing');

--> statement-breakpoint

CREATE TYPE "preview_deployment_status" AS ENUM ('pending', 'building', 'deploying', 'active', 'failed', 'deleted');

--> statement-breakpoint

CREATE TYPE "project_role" AS ENUM ('owner', 'maintainer', 'deployer', 'member');

--> statement-breakpoint

CREATE TYPE "report_delivery_status" AS ENUM ('claimed', 'delivered', 'failed');

--> statement-breakpoint

CREATE TYPE "resource_ownership_status" AS ENUM ('active', 'stale', 'revoked');

--> statement-breakpoint

CREATE TYPE "rollback_status" AS ENUM ('pending', 'in_progress', 'completed', 'failed', 'cancelled');

--> statement-breakpoint

CREATE TYPE "schedule_run_attempt_status" AS ENUM ('running', 'success', 'failed', 'timeout', 'skipped');

--> statement-breakpoint

CREATE TYPE "schedule_run_log_stream" AS ENUM ('stdout', 'stderr', 'system');

--> statement-breakpoint

CREATE TYPE "service_provider_type" AS ENUM ('github', 'gitlab', 'gitea', 'bitbucket', 'container-registry', 'artifact-bundle', 'manual');

--> statement-breakpoint

CREATE TYPE "service_runner_type" AS ENUM ('manual', 'compose', 'orchestrator', 'kubernetes', 'nomad', 'static', 'worker-runtime', 'mock');

--> statement-breakpoint

CREATE TYPE "service_schedule_kind" AS ENUM ('cron', 'interval');

--> statement-breakpoint

CREATE TYPE "service_schedule_overlap" AS ENUM ('skip', 'allow', 'replace');

--> statement-breakpoint

CREATE TYPE "service_schedule_run_status" AS ENUM ('queued', 'running', 'success', 'failed', 'skipped');

--> statement-breakpoint

CREATE TYPE "service_schedule_run_trigger" AS ENUM ('clock', 'manual', 'webhook');

--> statement-breakpoint

CREATE TYPE "service_type" AS ENUM ('application', 'compose', 'sub-services', 'database', 'static', 'worker', 'kubernetes', 'nomad');

--> statement-breakpoint

CREATE TYPE "source_type" AS ENUM ('github', 'gitlab', 'git', 'upload', 'custom', 'gitea', 'bitbucket');

--> statement-breakpoint

CREATE TYPE "ssl_provider" AS ENUM ('letsencrypt', 'custom', 'none');

--> statement-breakpoint

CREATE TYPE "template_kind" AS ENUM ('provider', 'build', 'deploy', 'route', 'preview', 'dependency', 'app', 'database');

--> statement-breakpoint

CREATE TYPE "template_scope" AS ENUM ('global', 'provider', 'project', 'environment', 'run');

--> statement-breakpoint

CREATE TYPE "template_status" AS ENUM ('draft', 'active', 'deprecated', 'archived');

--> statement-breakpoint

CREATE TYPE "variable_resolution_status" AS ENUM ('pending', 'resolved', 'failed');

--> statement-breakpoint

CREATE TYPE "verification_method" AS ENUM ('txt_record', 'cname_record');

--> statement-breakpoint

CREATE TYPE "verification_status" AS ENUM ('pending', 'verified', 'failed');

--> statement-breakpoint

CREATE TYPE "webhook_attempt_status" AS ENUM ('delivered', 'failed');

--> statement-breakpoint

CREATE TYPE "webhook_delivery_status" AS ENUM ('pending', 'delivering', 'retrying', 'delivered', 'failed', 'dead-letter');

--> statement-breakpoint

--
-- Name: app_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "app_jobs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"project_id" uuid,
	"deployment_id" uuid,
	"status" app_job_status DEFAULT 'queued'::app_job_status NOT NULL,
	"command" text NOT NULL,
	"payload" jsonb NOT NULL,
	"result" jsonb,
	"error" text,
	"idempotency_key" text,
	"attempt" integer DEFAULT 1 NOT NULL,
	"max_attempts" integer DEFAULT 1 NOT NULL,
	"timeout_seconds" integer NOT NULL,
	"ttl_seconds" integer NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: bucket_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "bucket_credentials" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"bucket_id" uuid NOT NULL,
	"access_key_id" text NOT NULL,
	"status" bucket_credential_status DEFAULT 'active'::bucket_credential_status NOT NULL,
	"origin" bucket_credential_origin NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"issued_by" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: bucket_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "bucket_policies" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"bucket_id" uuid NOT NULL,
	"visibility" bucket_visibility DEFAULT 'private'::bucket_visibility NOT NULL,
	"policy" jsonb,
	"status" bucket_policy_status DEFAULT 'pending'::bucket_policy_status NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"applied_at" timestamp with time zone,
	"applied_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bucket_policies_version_check" CHECK ((version >= 0))
);

--> statement-breakpoint

--
-- Name: build_artifacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "build_artifacts" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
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
	"signature_status" text DEFAULT 'skipped'::text NOT NULL,
	"signature_detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: build_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "build_attempts" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"deployment_id" uuid,
	"service_id" uuid,
	"project_id" uuid,
	"builder" text NOT NULL,
	"builder_requested" text,
	"builder_reason" text,
	"state" build_attempt_state DEFAULT 'queued'::build_attempt_state NOT NULL,
	"execution_mode" text DEFAULT 'local'::text NOT NULL,
	"runner_name" text,
	"source_ref" text,
	"image" text,
	"image_digest" text,
	"failure_stage" text,
	"failure_exit_code" integer,
	"failure_reason" text,
	"failure_log_tail" text,
	"last_log_seq" integer,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"duration_ms" integer,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: build_log_chunks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "build_log_chunks" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"lines" jsonb NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: cdn_configurations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cdn_configurations" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" uuid,
	"host" text NOT NULL,
	"provider" text DEFAULT 'none'::text NOT NULL,
	"default_ttl_seconds" integer DEFAULT 3600 NOT NULL,
	"cache_rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cdn_configurations_cache_rules_array_check" CHECK ((jsonb_typeof(cache_rules) = 'array'::text)),
	CONSTRAINT "cdn_configurations_default_ttl_check" CHECK (((default_ttl_seconds >= 0) AND (default_ttl_seconds <= 31536000))),
	CONSTRAINT "cdn_configurations_host_lowercase_check" CHECK ((host = lower(host))),
	CONSTRAINT "cdn_configurations_provider_check" CHECK ((provider = ANY (ARRAY['none'::text, 'http'::text]))),
	CONSTRAINT "cdn_configurations_row_version_check" CHECK ((row_version >= 1))
);

--> statement-breakpoint

--
-- Name: cdn_purges; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cdn_purges" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"config_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"targets" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"outcome" text NOT NULL,
	"reason_code" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cdn_purges_kind_check" CHECK ((kind = ANY (ARRAY['all'::text, 'path'::text, 'tag'::text]))),
	CONSTRAINT "cdn_purges_outcome_check" CHECK ((outcome = ANY (ARRAY['purged'::text, 'refused'::text, 'failed'::text]))),
	CONSTRAINT "cdn_purges_reason_code_check" CHECK (((reason_code IS NULL) OR (reason_code = ANY (ARRAY['not_configured'::text, 'provider_unreachable'::text, 'provider_rejected'::text, 'invalid_response'::text, 'invalid_target'::text])))),
	CONSTRAINT "cdn_purges_targets_array_check" CHECK ((jsonb_typeof(targets) = 'array'::text))
);

--> statement-breakpoint

--
-- Name: database_backup_executions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "database_backup_executions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"database_id" uuid NOT NULL,
	"schedule_id" uuid,
	"status" backup_execution_status DEFAULT 'running'::backup_execution_status NOT NULL,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"finished_at" timestamp,
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"storage_key" text,
	"encryption" text DEFAULT 'aes-256-gcm'::text NOT NULL,
	"error" text,
	"pruned_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"checksum" text,
	"drill" jsonb
);

--> statement-breakpoint

--
-- Name: database_backup_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "database_backup_schedules" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"database_id" uuid NOT NULL,
	"cron" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"retention_count" integer DEFAULT 7 NOT NULL,
	"retention_days" integer DEFAULT 0 NOT NULL,
	"max_storage_bytes" bigint DEFAULT 0 NOT NULL,
	"destination" text DEFAULT 'local'::text NOT NULL,
	"last_run_at" timestamp,
	"next_run_at" timestamp,
	"created_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: database_base_backups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "database_base_backups" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"database_id" uuid NOT NULL,
	"status" text DEFAULT 'running'::text NOT NULL,
	"timeline" integer,
	"system_identifier" text,
	"postgres_version" text,
	"start_lsn" text,
	"stop_lsn" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	"storage_key" text NOT NULL,
	"archive_volume" text NOT NULL,
	"checksum" text,
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"first_wal_segment" text,
	"last_wal_segment" text,
	"error" text,
	"pruned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: database_branches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "database_branches" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"source_database_id" uuid NOT NULL,
	"name" text NOT NULL,
	"database_name" text NOT NULL,
	"mode" text NOT NULL,
	"status" text DEFAULT 'creating'::text NOT NULL,
	"source_backup_execution_id" uuid,
	"pitr_target_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"size_bytes" bigint,
	"last_error" text,
	"created_by" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "database_branches_mode_check" CHECK ((mode = ANY (ARRAY['live'::text, 'backup'::text, 'pitr'::text]))),
	CONSTRAINT "database_branches_status_check" CHECK ((status = ANY (ARRAY['creating'::text, 'restoring'::text, 'ready'::text, 'failed'::text, 'expiring'::text, 'expired'::text, 'deleting'::text, 'deleted'::text])))
);

--> statement-breakpoint

--
-- Name: database_operations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "database_operations" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"database_id" uuid,
	"service_id" uuid,
	"database_name" text NOT NULL,
	"kind" database_operation_kind NOT NULL,
	"status" database_operation_status DEFAULT 'pending'::database_operation_status NOT NULL,
	"actor" text,
	"idempotency_key" text,
	"attempt" integer DEFAULT 0 NOT NULL,
	"confirmation_token_hash" text,
	"confirmation_expires_at" timestamp with time zone,
	"params" jsonb,
	"result" jsonb,
	"error_code" text,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: database_pitr_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "database_pitr_config" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"database_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'disabled'::text NOT NULL,
	"archive_volume" text NOT NULL,
	"archive_destination" text DEFAULT 'local-volume'::text NOT NULL,
	"base_interval_seconds" integer DEFAULT 86400 NOT NULL,
	"base_retention_days" integer DEFAULT 7 NOT NULL,
	"wal_retention_days" integer DEFAULT 7 NOT NULL,
	"last_archive_at" timestamp with time zone,
	"last_archive_failure" text,
	"last_base_backup_at" timestamp with time zone,
	"last_restore_at" timestamp with time zone,
	"oldest_recoverable_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: database_replica_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "database_replica_members" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"replica_set_id" uuid NOT NULL,
	"database_id" uuid NOT NULL,
	"role" text DEFAULT 'standby'::text NOT NULL,
	"status" text DEFAULT 'provisioning'::text NOT NULL,
	"service_name" text NOT NULL,
	"volume_name" text NOT NULL,
	"endpoint" text NOT NULL,
	"node_id" text,
	"last_lsn" text,
	"replay_lsn" text,
	"lag_bytes" bigint DEFAULT 0 NOT NULL,
	"lag_seconds" integer DEFAULT 0 NOT NULL,
	"cloned_at" timestamp with time zone,
	"lease_epoch" integer DEFAULT 0 NOT NULL,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: database_replica_set_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "database_replica_set_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"replica_set_id" uuid NOT NULL,
	"database_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"outcome" text NOT NULL,
	"actor" text,
	"epoch" integer DEFAULT 0 NOT NULL,
	"timeline" integer,
	"from_primary_member_id" uuid,
	"to_primary_member_id" uuid,
	"data_loss_bytes" bigint,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: database_replica_sets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "database_replica_sets" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"database_id" uuid NOT NULL,
	"status" text DEFAULT 'disabled'::text NOT NULL,
	"topology" text DEFAULT 'single-node'::text NOT NULL,
	"endpoint" text NOT NULL,
	"standby_count" integer DEFAULT 1 NOT NULL,
	"auto_failover" boolean DEFAULT false NOT NULL,
	"lease_owner_member_id" text,
	"lease_epoch" integer DEFAULT 0 NOT NULL,
	"lease_expires_at" timestamp with time zone,
	"primary_member_id" uuid,
	"last_failover_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: database_restore_points; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "database_restore_points" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"database_id" uuid NOT NULL,
	"status" text DEFAULT 'planned'::text NOT NULL,
	"target_time" timestamp with time zone NOT NULL,
	"base_backup_id" uuid,
	"plan" jsonb,
	"verification" jsonb,
	"error" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: database_wal_segments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "database_wal_segments" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"database_id" uuid NOT NULL,
	"timeline" integer NOT NULL,
	"segment" text NOT NULL,
	"start_lsn" text NOT NULL,
	"end_lsn" text NOT NULL,
	"status" text DEFAULT 'archived'::text NOT NULL,
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"pruned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_approval_votes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_approval_votes" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"deployment_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"decision" deployment_approval_vote_decision NOT NULL,
	"comment" text,
	"decided_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_approvals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_approvals" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"deployment_id" uuid NOT NULL,
	"status" deployment_approval_status DEFAULT 'pending'::deployment_approval_status NOT NULL,
	"requested_by" text,
	"requested_by_system" text,
	"required_role" text DEFAULT 'maintainer'::text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp,
	"comment" text,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"required_approvals" integer DEFAULT 1 NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_cache; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_cache" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"repository_id" text NOT NULL,
	"branch" text NOT NULL,
	"commit_sha" text NOT NULL,
	"commit_message" text,
	"commit_author" text,
	"commit_date" timestamp with time zone,
	"changed_files" jsonb NOT NULL,
	"deployment_id" uuid,
	"base_path" text DEFAULT '/'::text,
	"cache_strategy" cache_strategy DEFAULT 'strict'::cache_strategy NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_dead_letter_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_dead_letter_jobs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"original_job_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"type" deployment_queue_job_type NOT NULL,
	"payload" jsonb NOT NULL,
	"reason" deployment_dead_letter_reason NOT NULL,
	"attempts" integer NOT NULL,
	"max_attempts" integer NOT NULL,
	"last_error" text,
	"moved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"moved_by" text,
	"replay_count" integer DEFAULT 0 NOT NULL,
	"last_replay_at" timestamp with time zone,
	"metadata" jsonb
);

--> statement-breakpoint

--
-- Name: deployment_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_jobs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"deployment_id" uuid NOT NULL,
	"queue_job_id" uuid,
	"idempotency_key" text NOT NULL,
	"attempt_key" text NOT NULL,
	"type" text NOT NULL,
	"status" deployment_job_status DEFAULT 'queued'::deployment_job_status NOT NULL,
	"lease_owner" text,
	"lock_token" text,
	"attempt" integer DEFAULT 1 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"heartbeat_at" timestamp with time zone,
	"lease_expires_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"outcome" text,
	"error" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_logs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"deployment_id" uuid NOT NULL,
	"level" log_level DEFAULT 'info'::log_level NOT NULL,
	"message" text NOT NULL,
	"phase" text,
	"step" text,
	"service" text,
	"stage" text,
	"metadata" jsonb,
	"timestamp" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_manifests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_manifests" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"deployment_id" uuid NOT NULL,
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
	CONSTRAINT "deployment_manifests_scan_verdict_check" CHECK (((scan_verdict IS NULL) OR (scan_verdict = ANY (ARRAY['passed'::text, 'blocked'::text, 'warning'::text, 'disabled'::text, 'error'::text, 'unknown'::text])))),
	CONSTRAINT "deployment_manifests_schema_version_check" CHECK ((schema_version > 0))
);

--> statement-breakpoint

--
-- Name: deployment_queue_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_queue_jobs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"type" deployment_queue_job_type NOT NULL,
	"status" deployment_queue_job_status DEFAULT 'queued'::deployment_queue_job_status NOT NULL,
	"idempotency_key" text NOT NULL,
	"worker_id" text,
	"lock_token" text,
	"payload" jsonb NOT NULL,
	"deployment_id" uuid,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_heartbeat_at" timestamp with time zone,
	"lease_expires_at" timestamp with time zone,
	"connectivity_status" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"last_error" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" uuid
);

--> statement-breakpoint

--
-- Name: deployment_rollbacks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_rollbacks" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"from_deployment_id" uuid NOT NULL,
	"to_deployment_id" uuid NOT NULL,
	"triggered_by" text,
	"status" rollback_status DEFAULT 'pending'::rollback_status NOT NULL,
	"reason" text,
	"started_at" timestamp,
	"completed_at" timestamp,
	"failed_at" timestamp,
	"error_message" text,
	"metadata" jsonb,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_rules" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"name" text NOT NULL,
	"trigger" deployment_rule_trigger NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"branch_pattern" text,
	"exclude_branch_pattern" text,
	"tag_pattern" text,
	"pr_labels" jsonb,
	"pr_target_branches" jsonb,
	"require_approval" boolean DEFAULT false,
	"min_approvals" integer DEFAULT 1,
	"environment" text NOT NULL,
	"auto_merge_on_success" boolean DEFAULT false,
	"auto_delete_on_merge" boolean DEFAULT true,
	"environment_variables" jsonb,
	"builder_config_override" jsonb,
	"metadata" jsonb,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_run_resources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_run_resources" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"dependency_key" text NOT NULL,
	"mode" text NOT NULL,
	"owned" boolean DEFAULT false NOT NULL,
	"resource_id" text,
	"deployment_id" uuid,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_runs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"root_service_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"status" text DEFAULT 'running'::text NOT NULL,
	"plan" jsonb NOT NULL,
	"actor" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_schedule_states; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_schedule_states" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"last_slot" text,
	"last_run_at" timestamp with time zone,
	"last_deployment_id" uuid,
	"last_outcome" text,
	"last_reason" text,
	"next_run_at" timestamp with time zone,
	"row_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_streams; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_streams" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"core_stream_id" uuid,
	"name" text NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"deployment_id" uuid,
	"service_id" uuid,
	"project_id" uuid,
	"status_filter" deployment_status,
	"environment_filter" text,
	"event_types" jsonb,
	"replay_default" boolean DEFAULT true NOT NULL,
	"replay_limit_default" integer DEFAULT 100 NOT NULL,
	"created_by" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: deployment_trigger_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_trigger_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"event_name" text NOT NULL,
	"delivery_id" text,
	"source_id" text,
	"service_id" uuid,
	"ref" text,
	"decision" text NOT NULL,
	"reason" text,
	"deployment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: deployments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployments" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"triggered_by" text,
	"status" deployment_status DEFAULT 'pending'::deployment_status NOT NULL,
	"environment" text NOT NULL,
	"source_type" source_type NOT NULL,
	"source_config" jsonb,
	"build_started_at" timestamp,
	"build_completed_at" timestamp,
	"deploy_started_at" timestamp,
	"deploy_completed_at" timestamp,
	"container_name" text,
	"container_image" text,
	"domain_url" text,
	"health_check_url" text,
	"error_message" text,
	"phase" deployment_phase DEFAULT 'queued'::deployment_phase,
	"phase_progress" integer DEFAULT 0,
	"phase_metadata" jsonb,
	"phase_updated_at" timestamp,
	"metadata" jsonb,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"environment_id" uuid,
	"release_manifest" jsonb,
	"image_digest" text,
	"organization_id" text NOT NULL
);

--> statement-breakpoint

--
-- Name: docker_image_sboms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "docker_image_sboms" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"deployment_id" uuid,
	"service_id" uuid,
	"image" text NOT NULL,
	"digest" text NOT NULL,
	"format" text DEFAULT 'spdx-json'::text NOT NULL,
	"document" jsonb NOT NULL,
	"document_sha256" text NOT NULL,
	"generator" text NOT NULL,
	"package_count" integer DEFAULT 0 NOT NULL,
	"sbom_status" docker_image_sbom_status DEFAULT 'generated'::docker_image_sbom_status NOT NULL,
	"sbom_path" text,
	"sbom_reason" text,
	"cosign_status" docker_image_cosign_status DEFAULT 'skipped'::docker_image_cosign_status NOT NULL,
	"cosign_signature" docker_image_cosign_status DEFAULT 'skipped'::docker_image_cosign_status NOT NULL,
	"cosign_attestation" docker_image_cosign_status DEFAULT 'skipped'::docker_image_cosign_status NOT NULL,
	"cosign_detail" text,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: docker_image_security_lifecycle; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "docker_image_security_lifecycle" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"image_identifier_normalized" text NOT NULL,
	"current_generation" integer DEFAULT 1 NOT NULL,
	"lifecycle_state" docker_image_lifecycle_state DEFAULT 'alive'::docker_image_lifecycle_state NOT NULL,
	"first_seen_at" timestamp NOT NULL,
	"last_seen_at" timestamp NOT NULL,
	"deleted_at" timestamp,
	"revived_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: docker_image_security_scan_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "docker_image_security_scan_history" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"image_id" text NOT NULL,
	"image_identifier_normalized" text NOT NULL,
	"image_generation" integer DEFAULT 1 NOT NULL,
	"scan_hash" text NOT NULL,
	"vulnerabilities" jsonb NOT NULL,
	"scan_summary" jsonb NOT NULL,
	"scan_status" docker_image_security_scan_status DEFAULT 'completed'::docker_image_security_scan_status NOT NULL,
	"created_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: docker_image_security_scans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "docker_image_security_scans" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"image_id" text NOT NULL,
	"image_identifier_normalized" text NOT NULL,
	"vulnerabilities" jsonb NOT NULL,
	"scan_summary" jsonb NOT NULL,
	"last_updated" timestamp NOT NULL,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"image_generation" integer DEFAULT 1 NOT NULL,
	"scan_status" docker_image_security_scan_status DEFAULT 'completed'::docker_image_security_scan_status NOT NULL
);

--> statement-breakpoint

--
-- Name: docker_runtime_activities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "docker_runtime_activities" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"event_fingerprint" text NOT NULL,
	"event_id" text,
	"flow_id" text NOT NULL,
	"depends_on_flow_id" text,
	"source" text NOT NULL,
	"action" text NOT NULL,
	"actor_id" text,
	"status" docker_runtime_activity_status DEFAULT 'info'::docker_runtime_activity_status NOT NULL,
	"category" docker_runtime_activity_category DEFAULT 'runtime-event'::docker_runtime_activity_category NOT NULL,
	"severity" docker_runtime_activity_severity DEFAULT 'info'::docker_runtime_activity_severity NOT NULL,
	"progress" integer,
	"stage" text,
	"scanner" text,
	"message" text,
	"actor_attributes" jsonb NOT NULL,
	"payload" jsonb NOT NULL,
	"raw" jsonb NOT NULL,
	"occurred_at" timestamp NOT NULL,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: edge_function_deployments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "edge_function_deployments" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"function_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"reason_code" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "edge_function_deployments_action_check" CHECK ((action = ANY (ARRAY['deploy'::text, 'rollback'::text]))),
	CONSTRAINT "edge_function_deployments_outcome_check" CHECK ((outcome = ANY (ARRAY['deployed'::text, 'refused'::text, 'failed'::text]))),
	CONSTRAINT "edge_function_deployments_reason_code_check" CHECK (((reason_code IS NULL) OR (reason_code = ANY (ARRAY['not_configured'::text, 'provider_unreachable'::text, 'provider_rejected'::text, 'invalid_response'::text, 'invalid_target'::text])))),
	CONSTRAINT "edge_function_deployments_version_check" CHECK ((version >= 1))
);

--> statement-breakpoint

--
-- Name: edge_function_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "edge_function_versions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"function_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"runtime" text NOT NULL,
	"route" text NOT NULL,
	"domain" text NOT NULL,
	"source_kind" text NOT NULL,
	"source" text NOT NULL,
	"env_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "edge_function_versions_version_check" CHECK ((version >= 1))
);

--> statement-breakpoint

--
-- Name: edge_functions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "edge_functions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" uuid NOT NULL,
	"service_id" uuid,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"runtime" text NOT NULL,
	"route" text NOT NULL,
	"domain" text NOT NULL,
	"source_kind" text NOT NULL,
	"source" text NOT NULL,
	"env_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deployed_version" integer,
	"deployed_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "edge_functions_domain_lowercase_check" CHECK ((domain = lower(domain))),
	CONSTRAINT "edge_functions_env_refs_array_check" CHECK ((jsonb_typeof(env_refs) = 'array'::text)),
	CONSTRAINT "edge_functions_route_check" CHECK ((route ~~ '/%'::text)),
	CONSTRAINT "edge_functions_row_version_check" CHECK ((row_version >= 1)),
	CONSTRAINT "edge_functions_runtime_check" CHECK ((runtime = ANY (ARRAY['javascript'::text, 'wasm'::text, 'container'::text]))),
	CONSTRAINT "edge_functions_source_kind_check" CHECK ((source_kind = ANY (ARRAY['inline'::text, 'artifact_ref'::text]))),
	CONSTRAINT "edge_functions_version_check" CHECK ((version >= 1))
);

--> statement-breakpoint

--
-- Name: environment_promotions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "environment_promotions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"source_environment_id" uuid NOT NULL,
	"target_environment_id" uuid NOT NULL,
	"service_id" uuid,
	"status" text DEFAULT 'pending'::text NOT NULL,
	"promoted_by" text,
	"source_deployment_id" uuid,
	"target_deployment_id" uuid,
	"metadata" jsonb,
	"started_at" timestamp NOT NULL,
	"completed_at" timestamp,
	"created_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: feature_flag_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "feature_flag_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"flag_id" uuid NOT NULL,
	"organization_id" text NOT NULL,
	"action" text NOT NULL,
	"actor_id" text,
	"before" jsonb,
	"after" jsonb,
	"note" text DEFAULT ''::text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feature_flag_events_action_check" CHECK ((action = ANY (ARRAY['created'::text, 'updated'::text, 'deleted'::text, 'enabled'::text, 'disabled'::text, 'value_changed'::text, 'rollout_changed'::text, 'scope_changed'::text])))
);

--> statement-breakpoint

--
-- Name: feature_flags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "feature_flags" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT ''::text NOT NULL,
	"kind" text NOT NULL,
	"value" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"scope_kind" text NOT NULL,
	"scope_ref" text NOT NULL,
	"project_id" uuid,
	"environment_id" uuid,
	"service_id" uuid,
	"priority" integer DEFAULT 0 NOT NULL,
	"rollout_percentage" integer DEFAULT 100 NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feature_flags_key_check" CHECK ((key ~ '^[a-z0-9][a-z0-9._-]{0,119}$'::text)),
	CONSTRAINT "feature_flags_kind_check" CHECK ((kind = ANY (ARRAY['boolean'::text, 'string'::text, 'number'::text, 'json'::text]))),
	CONSTRAINT "feature_flags_rollout_check" CHECK (((rollout_percentage >= 0) AND (rollout_percentage <= 100))),
	CONSTRAINT "feature_flags_row_version_check" CHECK ((row_version >= 1)),
	CONSTRAINT "feature_flags_scope_check" CHECK (((scope_kind = 'platform'::text) AND (project_id IS NULL) AND (environment_id IS NULL) AND (service_id IS NULL) AND (scope_ref = 'platform'::text)) OR ((scope_kind = 'project'::text) AND (project_id IS NOT NULL) AND (environment_id IS NULL) AND (service_id IS NULL) AND (scope_ref = (project_id)::text)) OR ((scope_kind = 'environment'::text) AND (project_id IS NULL) AND (environment_id IS NOT NULL) AND (service_id IS NULL) AND (scope_ref = (environment_id)::text)) OR ((scope_kind = 'service'::text) AND (project_id IS NULL) AND (environment_id IS NULL) AND (service_id IS NOT NULL) AND (scope_ref = (service_id)::text))),
	CONSTRAINT "feature_flags_value_kind_check" CHECK (((kind = 'boolean'::text) AND (jsonb_typeof(value) = 'boolean'::text)) OR ((kind = 'string'::text) AND (jsonb_typeof(value) = 'string'::text)) OR ((kind = 'number'::text) AND (jsonb_typeof(value) = 'number'::text)) OR ((kind = 'json'::text) AND (jsonb_typeof(value) = ANY (ARRAY['object'::text, 'array'::text]))))
);

--> statement-breakpoint

--
-- Name: image_project_membership; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "image_project_membership" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"image_identifier_normalized" text NOT NULL,
	"project_id" uuid NOT NULL,
	"service_id" uuid,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: kubernetes_clusters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "kubernetes_clusters" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"api_url" text NOT NULL,
	"namespace" text DEFAULT 'default'::text NOT NULL,
	"auth_mode" text DEFAULT 'token'::text NOT NULL,
	"token" text,
	"ca_cert" text,
	"route_base_url" text,
	"ingress_class" text,
	"gateway_name" text,
	"gateway_namespace" text,
	"storage_class" text,
	"default_cluster" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'pending'::text NOT NULL,
	"last_error" text,
	"last_checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kubernetes_clusters_auth_mode_check" CHECK ((auth_mode = ANY (ARRAY['token'::text, 'service-account'::text]))),
	CONSTRAINT "kubernetes_clusters_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'ready'::text, 'unreachable'::text, 'disabled'::text]))),
	CONSTRAINT "kubernetes_clusters_token_mode_check" CHECK (((auth_mode <> 'token'::text) OR (token IS NOT NULL)))
);

--> statement-breakpoint

--
-- Name: local_build_cache; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "local_build_cache" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"cache_key" text NOT NULL,
	"storage_path" text NOT NULL,
	"size_bytes" integer,
	"metadata" jsonb,
	"created_at" timestamp NOT NULL,
	"expires_at" timestamp
);

--> statement-breakpoint

--
-- Name: local_queue_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "local_queue_jobs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"deployment_run_id" uuid,
	"job_type" text NOT NULL,
	"state" local_job_state DEFAULT 'queued'::local_job_state NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"payload" jsonb NOT NULL,
	"scheduled_at" timestamp NOT NULL,
	"started_at" timestamp,
	"finished_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: local_runtime_processes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "local_runtime_processes" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"deployment_run_id" uuid,
	"service_id" uuid,
	"container_name" text,
	"process_key" text,
	"status" text NOT NULL,
	"metadata" jsonb,
	"started_at" timestamp,
	"stopped_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: log_drain_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "log_drain_deliveries" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"drain_id" uuid NOT NULL,
	"status" log_drain_delivery_status NOT NULL,
	"batch_size" integer NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"status_code" integer,
	"error" text,
	"first_attempt_at" timestamp NOT NULL,
	"last_attempt_at" timestamp NOT NULL,
	"delivered_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: log_drains; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "log_drains" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" log_drain_kind NOT NULL,
	"url" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"headers" jsonb,
	"token" text,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"batch_size" integer DEFAULT 100 NOT NULL,
	"flush_interval_ms" integer DEFAULT 5000 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: managed_databases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "managed_databases" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"name" text NOT NULL,
	"engine" managed_database_engine NOT NULL,
	"image" text NOT NULL,
	"port" integer NOT NULL,
	"database_name" text NOT NULL,
	"username" text NOT NULL,
	"password" text NOT NULL,
	"volume_name" text NOT NULL,
	"status" managed_database_status DEFAULT 'provisioning'::managed_database_status NOT NULL,
	"public_port" integer,
	"public_port_expires_at" timestamp,
	"metadata" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"cpu_limit_millicores" integer,
	"memory_limit_mb" integer
);

--> statement-breakpoint

--
-- Name: metering_rollups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "metering_rollups" (
	"id" bigint NOT NULL,
	"resolution" text NOT NULL,
	"bucket_start" timestamp with time zone NOT NULL,
	"bucket_end" timestamp with time zone NOT NULL,
	"project_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"cpu_core_seconds" numeric(24, 6) DEFAULT 0 NOT NULL,
	"memory_byte_seconds" numeric(30, 0) DEFAULT 0 NOT NULL,
	"network_rx_bytes" numeric(30, 0) DEFAULT 0 NOT NULL,
	"network_tx_bytes" numeric(30, 0) DEFAULT 0 NOT NULL,
	"block_read_bytes" numeric(30, 0) DEFAULT 0 NOT NULL,
	"block_write_bytes" numeric(30, 0) DEFAULT 0 NOT NULL,
	"running_replicas_max" integer DEFAULT 0 NOT NULL,
	"sample_count" integer DEFAULT 0 NOT NULL,
	"storage_bytes_max" numeric(30, 0),
	"host_disk_used_bytes_max" numeric(30, 0),
	"host_disk_total_bytes_max" numeric(30, 0),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: metering_rollups_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "metering_rollups_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: metering_rollups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "metering_rollups_id_seq" OWNED BY "metering_rollups"."id";

--> statement-breakpoint

--
-- Name: metering_samples; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "metering_samples" (
	"id" bigint NOT NULL,
	"sampled_at" timestamp with time zone NOT NULL,
	"project_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"node_id" text,
	"cpu_core_seconds" numeric(24, 6) DEFAULT 0 NOT NULL,
	"memory_byte_seconds" numeric(30, 0) DEFAULT 0 NOT NULL,
	"network_rx_bytes" numeric(30, 0) DEFAULT 0 NOT NULL,
	"network_tx_bytes" numeric(30, 0) DEFAULT 0 NOT NULL,
	"block_read_bytes" numeric(30, 0) DEFAULT 0 NOT NULL,
	"block_write_bytes" numeric(30, 0) DEFAULT 0 NOT NULL,
	"running_replicas" integer DEFAULT 0 NOT NULL,
	"host_disk_used_bytes" numeric(30, 0),
	"host_disk_total_bytes" numeric(30, 0),
	"storage_bytes" numeric(30, 0),
	"source" text DEFAULT 'docker'::text NOT NULL
);

--> statement-breakpoint

--
-- Name: metering_samples_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "metering_samples_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: metering_samples_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "metering_samples_id_seq" OWNED BY "metering_samples"."id";

--> statement-breakpoint

--
-- Name: project_registry_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "project_registry_credentials" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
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

--
-- Name: request_captures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "request_captures" (
	"event_id" uuid NOT NULL,
	"request_headers" jsonb,
	"response_headers" jsonb,
	"request_body" text,
	"response_body" text,
	"truncated" boolean DEFAULT false NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: request_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "request_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"fingerprint" text NOT NULL,
	"method" text NOT NULL,
	"host" text NOT NULL,
	"path" text NOT NULL,
	"status" integer NOT NULL,
	"status_class" text NOT NULL,
	"duration_ms" integer,
	"bytes" bigint,
	"client_address" text,
	"user_agent" text,
	"router" text,
	"service" text,
	"entry_point" text,
	"request_id" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: runbook_action_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "runbook_action_runs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"action_id" uuid,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending'::text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"outcome" jsonb,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "runbook_action_runs_attempts_check" CHECK ((attempts >= 0)),
	CONSTRAINT "runbook_action_runs_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'succeeded'::text, 'failed'::text, 'skipped'::text, 'dry_run'::text, 'unsupported'::text])))
);

--> statement-breakpoint

--
-- Name: runbook_actions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "runbook_actions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"runbook_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"continue_on_failure" boolean DEFAULT false NOT NULL,
	"retries" integer DEFAULT 0 NOT NULL,
	"timeout_seconds" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "runbook_actions_kind_check" CHECK ((kind = ANY (ARRAY['restart'::text, 'redeploy'::text, 'scale'::text, 'rollback'::text, 'run_command'::text, 'webhook'::text]))),
	CONSTRAINT "runbook_actions_position_check" CHECK (("position" >= 0)),
	CONSTRAINT "runbook_actions_retries_check" CHECK (((retries >= 0) AND (retries <= 20))),
	CONSTRAINT "runbook_actions_timeout_seconds_check" CHECK (((timeout_seconds IS NULL) OR ((timeout_seconds >= 1) AND (timeout_seconds <= 86400))))
);

--> statement-breakpoint

--
-- Name: runbook_approvals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "runbook_approvals" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"runbook_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"requested_by" text,
	"approver_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'pending'::text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"comment" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "runbook_approvals_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'expired'::text])))
);

--> statement-breakpoint

--
-- Name: runbook_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "runbook_events" (
	"id" bigint NOT NULL,
	"run_id" uuid,
	"runbook_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"actor" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: runbook_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "runbook_events_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: runbook_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "runbook_events_id_seq" OWNED BY "runbook_events"."id";

--> statement-breakpoint

--
-- Name: runbook_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "runbook_runs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"runbook_id" uuid NOT NULL,
	"organization_id" text NOT NULL,
	"status" text DEFAULT 'queued'::text NOT NULL,
	"trigger" text NOT NULL,
	"dry_run" boolean DEFAULT false NOT NULL,
	"actor" jsonb,
	"approval_id" uuid,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"error" text,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "runbook_runs_status_check" CHECK ((status = ANY (ARRAY['pending_approval'::text, 'queued'::text, 'running'::text, 'succeeded'::text, 'partial'::text, 'failed'::text, 'cancelled'::text, 'dry_run'::text]))),
	CONSTRAINT "runbook_runs_trigger_check" CHECK ((trigger = ANY (ARRAY['manual'::text, 'alert'::text, 'incident'::text, 'schedule'::text])))
);

--> statement-breakpoint

--
-- Name: runbooks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "runbooks" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text,
	"service_id" uuid,
	"name" text NOT NULL,
	"description" text DEFAULT ''::text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"trigger_kind" text NOT NULL,
	"trigger_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"approval_required" boolean DEFAULT false NOT NULL,
	"approver_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"dry_run_default" boolean DEFAULT false NOT NULL,
	"retry_limit" integer DEFAULT 0 NOT NULL,
	"timeout_seconds" integer DEFAULT 300 NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "runbooks_retry_limit_check" CHECK (((retry_limit >= 0) AND (retry_limit <= 20))),
	CONSTRAINT "runbooks_row_version_check" CHECK ((row_version >= 1)),
	CONSTRAINT "runbooks_timeout_seconds_check" CHECK (((timeout_seconds >= 1) AND (timeout_seconds <= 86400))),
	CONSTRAINT "runbooks_trigger_kind_check" CHECK ((trigger_kind = ANY (ARRAY['manual'::text, 'alert'::text, 'incident'::text, 'schedule'::text])))
);

--> statement-breakpoint

--
-- Name: runtime_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "runtime_logs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"fingerprint" text NOT NULL,
	"container_id" text NOT NULL,
	"container_name" text NOT NULL,
	"service_id" uuid,
	"project_id" uuid,
	"deployment_id" uuid,
	"environment" text,
	"stream" text NOT NULL,
	"level" text NOT NULL,
	"message" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: schedule_run_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "schedule_run_attempts" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"step_name" text DEFAULT 'command'::text NOT NULL,
	"attempt" integer NOT NULL,
	"status" schedule_run_attempt_status DEFAULT 'running'::schedule_run_attempt_status NOT NULL,
	"exit_code" integer,
	"container_id" text,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: schedule_run_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "schedule_run_logs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"step_name" text DEFAULT 'command'::text NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"sequence" integer NOT NULL,
	"stream" schedule_run_log_stream NOT NULL,
	"chunk" text NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: secret_leases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "secret_leases" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"policy_id" uuid NOT NULL,
	"organization_id" text,
	"target_kind" text NOT NULL,
	"target_ref" jsonb NOT NULL,
	"status" text DEFAULT 'active'::text NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"rotated_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_error" text,
	"credential_ciphertext" text,
	"revealed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "secret_leases_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'expired'::text, 'revoked'::text, 'rotation_failed'::text])))
);

--> statement-breakpoint

--
-- Name: secret_rotation_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "secret_rotation_policies" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"target_kind" text NOT NULL,
	"target_ref" jsonb NOT NULL,
	"interval_seconds" integer NOT NULL,
	"lease_ttl_seconds" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active'::text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_rotated_at" timestamp with time zone,
	"next_rotation_at" timestamp with time zone,
	"last_outcome" text,
	"unsupported_reason" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "secret_rotation_policies_interval_check" CHECK ((interval_seconds > 0)),
	CONSTRAINT "secret_rotation_policies_lease_ttl_check" CHECK ((lease_ttl_seconds >= 0)),
	CONSTRAINT "secret_rotation_policies_row_version_check" CHECK ((row_version >= 1)),
	CONSTRAINT "secret_rotation_policies_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'unsupported'::text]))),
	CONSTRAINT "secret_rotation_policies_target_kind_check" CHECK ((target_kind = ANY (ARRAY['environment_variable'::text, 'managed_database_user'::text, 'api_key'::text, 'provider_credential'::text])))
);

--> statement-breakpoint

--
-- Name: secret_rotation_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "secret_rotation_runs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"policy_id" uuid NOT NULL,
	"lease_id" uuid,
	"status" text DEFAULT 'running'::text NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"error" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "secret_rotation_runs_status_check" CHECK ((status = ANY (ARRAY['running'::text, 'succeeded'::text, 'failed'::text, 'unsupported'::text, 'skipped'::text])))
);

--> statement-breakpoint

--
-- Name: secret_rotation_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "secret_rotation_state" (
	"id" text NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"last_tick_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: service_schedule_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_schedule_runs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"schedule_id" uuid NOT NULL,
	"status" service_schedule_run_status DEFAULT 'queued'::service_schedule_run_status NOT NULL,
	"trigger" service_schedule_run_trigger NOT NULL,
	"started_at" timestamp,
	"finished_at" timestamp,
	"exit_code" integer,
	"container_id" text,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"step_results" jsonb,
	"actor" text,
	"scheduled_for" timestamp with time zone,
	"attempt" integer DEFAULT 1 NOT NULL,
	"log_excerpt" text
);

--> statement-breakpoint

--
-- Name: service_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_schedules" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"schedule_kind" service_schedule_kind NOT NULL,
	"expression" text NOT NULL,
	"timezone" text DEFAULT 'UTC'::text NOT NULL,
	"overlap" service_schedule_overlap DEFAULT 'skip'::service_schedule_overlap NOT NULL,
	"command" text,
	"retries" integer DEFAULT 0 NOT NULL,
	"timeout_seconds" integer DEFAULT 600 NOT NULL,
	"ttl_seconds" integer DEFAULT 3600 NOT NULL,
	"row_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"steps" jsonb,
	"paused_at" timestamp with time zone,
	"paused_by" text,
	"missed_run_policy" text DEFAULT 'run_once'::text NOT NULL,
	"retry_backoff_seconds" integer DEFAULT 0 NOT NULL
);

--> statement-breakpoint

--
-- Name: storage_bucket_usage_samples; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "storage_bucket_usage_samples" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"bucket_id" uuid NOT NULL,
	"measured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"size_bytes" bigint NOT NULL,
	"object_count" bigint NOT NULL
);

--> statement-breakpoint

--
-- Name: storage_buckets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "storage_buckets" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"name" text NOT NULL,
	"backend" text NOT NULL,
	"endpoint" text NOT NULL,
	"region" text NOT NULL,
	"bucket_name" text NOT NULL,
	"prefix" text,
	"force_path_style" boolean DEFAULT true NOT NULL,
	"access_key_id" text NOT NULL,
	"secret_access_key_sealed" text NOT NULL,
	"revoked_access_key_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text NOT NULL,
	"cors" jsonb,
	"lifecycle" jsonb,
	"retention_days" integer,
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"object_count" bigint DEFAULT 0 NOT NULL,
	"last_measured_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "storage_buckets_backend_check" CHECK ((backend = ANY (ARRAY['minio'::text, 'external-s3'::text]))),
	CONSTRAINT "storage_buckets_retention_days_check" CHECK (((retention_days IS NULL) OR (retention_days > 0))),
	CONSTRAINT "storage_buckets_status_check" CHECK ((status = ANY (ARRAY['provisioning'::text, 'ready'::text, 'degraded'::text, 'failed'::text, 'deleting'::text])))
);

--> statement-breakpoint

--
-- Name: webhook_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "webhook_deliveries" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"subscription_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"status" webhook_delivery_status DEFAULT 'pending'::webhook_delivery_status NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer NOT NULL,
	"next_attempt_at" timestamp DEFAULT now() NOT NULL,
	"last_status_code" integer,
	"last_error" text,
	"payload" jsonb NOT NULL,
	"occurred_at" timestamp NOT NULL,
	"locked_at" timestamp,
	"completed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: webhook_delivery_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "webhook_delivery_attempts" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"delivery_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"status" webhook_attempt_status NOT NULL,
	"status_code" integer,
	"error" text,
	"request_payload" jsonb,
	"response_body" text,
	"started_at" timestamp NOT NULL,
	"finished_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: webhook_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "webhook_subscriptions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"event_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"headers" jsonb,
	"secret" text NOT NULL,
	"secret_rotated_at" timestamp,
	"timeout_ms" integer DEFAULT 10000 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"backoff_base_ms" integer DEFAULT 1000 NOT NULL,
	"backoff_max_ms" integer DEFAULT 60000 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_subscriptions_backoff_check" CHECK ((backoff_max_ms >= backoff_base_ms)),
	CONSTRAINT "webhook_subscriptions_max_attempts_check" CHECK (((max_attempts >= 1) AND (max_attempts <= 10))),
	CONSTRAINT "webhook_subscriptions_timeout_check" CHECK (((timeout_ms >= 1000) AND (timeout_ms <= 30000)))
);

--> statement-breakpoint

--
-- Name: workload_egress_enforcements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "workload_egress_enforcements" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"deployment_id" uuid,
	"service_id" uuid,
	"project_id" uuid,
	"node_id" text NOT NULL,
	"chain" text NOT NULL,
	"mode" text NOT NULL,
	"state" text NOT NULL,
	"scope" text NOT NULL,
	"selector" jsonb,
	"detail" text,
	"applied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workload_egress_enforcements_chain_check" CHECK ((chain ~ '^DEPLOYER-EG-[0-9a-f]{8}$'::text)),
	CONSTRAINT "workload_egress_enforcements_mode_check" CHECK ((mode = ANY (ARRAY['platform'::text, 'static'::text, 'none'::text]))),
	CONSTRAINT "workload_egress_enforcements_scope_check" CHECK ((scope = ANY (ARRAY['tasks'::text, 'boundary'::text, 'none'::text]))),
	CONSTRAINT "workload_egress_enforcements_state_check" CHECK ((state = ANY (ARRAY['pending'::text, 'enforced'::text, 'failed'::text, 'unavailable'::text])))
);

--> statement-breakpoint

--
-- Name: metering_rollups id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "metering_rollups" ALTER COLUMN "id" SET DEFAULT nextval('public.metering_rollups_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: metering_samples id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "metering_samples" ALTER COLUMN "id" SET DEFAULT nextval('public.metering_samples_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: runbook_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "runbook_events" ALTER COLUMN "id" SET DEFAULT nextval('public.runbook_events_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: app_jobs app_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "app_jobs"
    ADD CONSTRAINT "app_jobs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: bucket_credentials bucket_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "bucket_credentials"
    ADD CONSTRAINT "bucket_credentials_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: bucket_policies bucket_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "bucket_policies"
    ADD CONSTRAINT "bucket_policies_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: build_artifacts build_artifacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "build_artifacts"
    ADD CONSTRAINT "build_artifacts_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: build_attempts build_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "build_attempts"
    ADD CONSTRAINT "build_attempts_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: build_log_chunks build_log_chunks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "build_log_chunks"
    ADD CONSTRAINT "build_log_chunks_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cdn_configurations cdn_configurations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cdn_configurations"
    ADD CONSTRAINT "cdn_configurations_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cdn_purges cdn_purges_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cdn_purges"
    ADD CONSTRAINT "cdn_purges_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: database_backup_executions database_backup_executions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "database_backup_executions"
    ADD CONSTRAINT "database_backup_executions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: database_backup_schedules database_backup_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "database_backup_schedules"
    ADD CONSTRAINT "database_backup_schedules_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: database_base_backups database_base_backups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "database_base_backups"
    ADD CONSTRAINT "database_base_backups_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: database_branches database_branches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "database_branches"
    ADD CONSTRAINT "database_branches_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: database_operations database_operations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "database_operations"
    ADD CONSTRAINT "database_operations_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: database_pitr_config database_pitr_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "database_pitr_config"
    ADD CONSTRAINT "database_pitr_config_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: database_replica_members database_replica_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "database_replica_members"
    ADD CONSTRAINT "database_replica_members_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: database_replica_set_events database_replica_set_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "database_replica_set_events"
    ADD CONSTRAINT "database_replica_set_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: database_replica_sets database_replica_sets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "database_replica_sets"
    ADD CONSTRAINT "database_replica_sets_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: database_restore_points database_restore_points_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "database_restore_points"
    ADD CONSTRAINT "database_restore_points_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: database_wal_segments database_wal_segments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "database_wal_segments"
    ADD CONSTRAINT "database_wal_segments_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_approval_votes deployment_approval_votes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_approval_votes"
    ADD CONSTRAINT "deployment_approval_votes_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_approvals deployment_approvals_deployment_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_approvals"
    ADD CONSTRAINT "deployment_approvals_deployment_id_unique" UNIQUE (deployment_id);

--> statement-breakpoint

--
-- Name: deployment_approvals deployment_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_approvals"
    ADD CONSTRAINT "deployment_approvals_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_cache deployment_cache_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_cache"
    ADD CONSTRAINT "deployment_cache_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_dead_letter_jobs deployment_dead_letter_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_dead_letter_jobs"
    ADD CONSTRAINT "deployment_dead_letter_jobs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_jobs deployment_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_jobs"
    ADD CONSTRAINT "deployment_jobs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_logs deployment_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_logs"
    ADD CONSTRAINT "deployment_logs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_manifests deployment_manifests_deployment_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_manifests"
    ADD CONSTRAINT "deployment_manifests_deployment_id_key" UNIQUE (deployment_id);

--> statement-breakpoint

--
-- Name: deployment_manifests deployment_manifests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_manifests"
    ADD CONSTRAINT "deployment_manifests_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_queue_jobs deployment_queue_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_queue_jobs"
    ADD CONSTRAINT "deployment_queue_jobs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_rollbacks deployment_rollbacks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_rollbacks"
    ADD CONSTRAINT "deployment_rollbacks_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_rules deployment_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_rules"
    ADD CONSTRAINT "deployment_rules_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_run_resources deployment_run_resources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_run_resources"
    ADD CONSTRAINT "deployment_run_resources_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_runs deployment_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_runs"
    ADD CONSTRAINT "deployment_runs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_schedule_states deployment_schedule_states_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_schedule_states"
    ADD CONSTRAINT "deployment_schedule_states_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_streams deployment_streams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_streams"
    ADD CONSTRAINT "deployment_streams_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_trigger_events deployment_trigger_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_trigger_events"
    ADD CONSTRAINT "deployment_trigger_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployments deployments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployments"
    ADD CONSTRAINT "deployments_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: docker_image_sboms docker_image_sboms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "docker_image_sboms"
    ADD CONSTRAINT "docker_image_sboms_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: docker_image_security_lifecycle docker_image_security_lifecycle_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "docker_image_security_lifecycle"
    ADD CONSTRAINT "docker_image_security_lifecycle_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: docker_image_security_scan_history docker_image_security_scan_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "docker_image_security_scan_history"
    ADD CONSTRAINT "docker_image_security_scan_history_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: docker_image_security_scans docker_image_security_scans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "docker_image_security_scans"
    ADD CONSTRAINT "docker_image_security_scans_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: docker_runtime_activities docker_runtime_activities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "docker_runtime_activities"
    ADD CONSTRAINT "docker_runtime_activities_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: edge_function_deployments edge_function_deployments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "edge_function_deployments"
    ADD CONSTRAINT "edge_function_deployments_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: edge_function_versions edge_function_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "edge_function_versions"
    ADD CONSTRAINT "edge_function_versions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: edge_functions edge_functions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "edge_functions"
    ADD CONSTRAINT "edge_functions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: environment_promotions environment_promotions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "environment_promotions"
    ADD CONSTRAINT "environment_promotions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: feature_flag_events feature_flag_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "feature_flag_events"
    ADD CONSTRAINT "feature_flag_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: feature_flags feature_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "feature_flags"
    ADD CONSTRAINT "feature_flags_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: image_project_membership image_project_membership_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "image_project_membership"
    ADD CONSTRAINT "image_project_membership_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: kubernetes_clusters kubernetes_clusters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "kubernetes_clusters"
    ADD CONSTRAINT "kubernetes_clusters_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: local_build_cache local_build_cache_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "local_build_cache"
    ADD CONSTRAINT "local_build_cache_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: local_queue_jobs local_queue_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "local_queue_jobs"
    ADD CONSTRAINT "local_queue_jobs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: local_runtime_processes local_runtime_processes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "local_runtime_processes"
    ADD CONSTRAINT "local_runtime_processes_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: log_drain_deliveries log_drain_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "log_drain_deliveries"
    ADD CONSTRAINT "log_drain_deliveries_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: log_drains log_drains_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "log_drains"
    ADD CONSTRAINT "log_drains_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: managed_databases managed_databases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "managed_databases"
    ADD CONSTRAINT "managed_databases_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: metering_rollups metering_rollups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "metering_rollups"
    ADD CONSTRAINT "metering_rollups_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: metering_samples metering_samples_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "metering_samples"
    ADD CONSTRAINT "metering_samples_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: project_registry_credentials project_registry_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "project_registry_credentials"
    ADD CONSTRAINT "project_registry_credentials_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: request_captures request_captures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "request_captures"
    ADD CONSTRAINT "request_captures_pkey" PRIMARY KEY (event_id);

--> statement-breakpoint

--
-- Name: request_events request_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "request_events"
    ADD CONSTRAINT "request_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: runbook_action_runs runbook_action_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "runbook_action_runs"
    ADD CONSTRAINT "runbook_action_runs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: runbook_actions runbook_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "runbook_actions"
    ADD CONSTRAINT "runbook_actions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: runbook_approvals runbook_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "runbook_approvals"
    ADD CONSTRAINT "runbook_approvals_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: runbook_events runbook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "runbook_events"
    ADD CONSTRAINT "runbook_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: runbook_runs runbook_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "runbook_runs"
    ADD CONSTRAINT "runbook_runs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: runbooks runbooks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "runbooks"
    ADD CONSTRAINT "runbooks_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: runtime_logs runtime_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "runtime_logs"
    ADD CONSTRAINT "runtime_logs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: schedule_run_attempts schedule_run_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "schedule_run_attempts"
    ADD CONSTRAINT "schedule_run_attempts_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: schedule_run_logs schedule_run_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "schedule_run_logs"
    ADD CONSTRAINT "schedule_run_logs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: secret_leases secret_leases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "secret_leases"
    ADD CONSTRAINT "secret_leases_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: secret_rotation_policies secret_rotation_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "secret_rotation_policies"
    ADD CONSTRAINT "secret_rotation_policies_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: secret_rotation_runs secret_rotation_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "secret_rotation_runs"
    ADD CONSTRAINT "secret_rotation_runs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: secret_rotation_state secret_rotation_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "secret_rotation_state"
    ADD CONSTRAINT "secret_rotation_state_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_schedule_runs service_schedule_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_schedule_runs"
    ADD CONSTRAINT "service_schedule_runs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_schedules service_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_schedules"
    ADD CONSTRAINT "service_schedules_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: storage_bucket_usage_samples storage_bucket_usage_samples_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "storage_bucket_usage_samples"
    ADD CONSTRAINT "storage_bucket_usage_samples_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: storage_buckets storage_buckets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "storage_buckets"
    ADD CONSTRAINT "storage_buckets_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: webhook_deliveries webhook_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "webhook_deliveries"
    ADD CONSTRAINT "webhook_deliveries_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: webhook_delivery_attempts webhook_delivery_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "webhook_delivery_attempts"
    ADD CONSTRAINT "webhook_delivery_attempts_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: webhook_subscriptions webhook_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "webhook_subscriptions"
    ADD CONSTRAINT "webhook_subscriptions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: workload_egress_enforcements workload_egress_enforcements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "workload_egress_enforcements"
    ADD CONSTRAINT "workload_egress_enforcements_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: app_jobs_service_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "app_jobs_service_created_idx" ON app_jobs USING btree (service_id, created_at);

--> statement-breakpoint

--
-- Name: app_jobs_service_idempotency_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "app_jobs_service_idempotency_uidx" ON app_jobs USING btree (service_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);

--> statement-breakpoint

--
-- Name: app_jobs_status_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "app_jobs_status_expires_idx" ON app_jobs USING btree (status, expires_at);

--> statement-breakpoint

--
-- Name: app_jobs_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "app_jobs_status_idx" ON app_jobs USING btree (status);

--> statement-breakpoint

--
-- Name: bucket_credentials_bucket_access_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "bucket_credentials_bucket_access_key_key" ON bucket_credentials USING btree (bucket_id, access_key_id);

--> statement-breakpoint

--
-- Name: bucket_credentials_bucket_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "bucket_credentials_bucket_status_idx" ON bucket_credentials USING btree (bucket_id, status);

--> statement-breakpoint

--
-- Name: bucket_policies_bucket_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "bucket_policies_bucket_id_key" ON bucket_policies USING btree (bucket_id);

--> statement-breakpoint

--
-- Name: build_artifacts_attempt_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "build_artifacts_attempt_uidx" ON build_artifacts USING btree (attempt_id);

--> statement-breakpoint

--
-- Name: build_artifacts_digest_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "build_artifacts_digest_idx" ON build_artifacts USING btree (digest);

--> statement-breakpoint

--
-- Name: build_artifacts_project_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "build_artifacts_project_created_idx" ON build_artifacts USING btree (project_id, created_at);

--> statement-breakpoint

--
-- Name: build_artifacts_service_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "build_artifacts_service_created_idx" ON build_artifacts USING btree (service_id, created_at);

--> statement-breakpoint

--
-- Name: build_attempts_deployment_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "build_attempts_deployment_created_idx" ON build_attempts USING btree (deployment_id, created_at);

--> statement-breakpoint

--
-- Name: build_attempts_project_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "build_attempts_project_created_idx" ON build_attempts USING btree (project_id, created_at);

--> statement-breakpoint

--
-- Name: build_attempts_service_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "build_attempts_service_created_idx" ON build_attempts USING btree (service_id, created_at);

--> statement-breakpoint

--
-- Name: build_attempts_state_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "build_attempts_state_created_idx" ON build_attempts USING btree (state, created_at);

--> statement-breakpoint

--
-- Name: build_log_chunks_attempt_seq_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "build_log_chunks_attempt_seq_idx" ON build_log_chunks USING btree (attempt_id, seq);

--> statement-breakpoint

--
-- Name: build_log_chunks_attempt_seq_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "build_log_chunks_attempt_seq_uidx" ON build_log_chunks USING btree (attempt_id, seq);

--> statement-breakpoint

--
-- Name: cdn_configurations_org_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cdn_configurations_org_created_idx" ON cdn_configurations USING btree (organization_id, created_at);

--> statement-breakpoint

--
-- Name: cdn_configurations_org_host_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "cdn_configurations_org_host_uq" ON cdn_configurations USING btree (organization_id, host);

--> statement-breakpoint

--
-- Name: cdn_configurations_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cdn_configurations_project_idx" ON cdn_configurations USING btree (project_id);

--> statement-breakpoint

--
-- Name: cdn_purges_config_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cdn_purges_config_created_idx" ON cdn_purges USING btree (config_id, created_at DESC);

--> statement-breakpoint

--
-- Name: database_backup_executions_database_status_started_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_backup_executions_database_status_started_idx" ON database_backup_executions USING btree (database_id, status, started_at);

--> statement-breakpoint

--
-- Name: database_backup_executions_schedule_started_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "database_backup_executions_schedule_started_uidx" ON database_backup_executions USING btree (schedule_id, started_at);

--> statement-breakpoint

--
-- Name: database_base_backups_database_started_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_base_backups_database_started_idx" ON database_base_backups USING btree (database_id, started_at);

--> statement-breakpoint

--
-- Name: database_base_backups_storage_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "database_base_backups_storage_uidx" ON database_base_backups USING btree (database_id, storage_key);

--> statement-breakpoint

--
-- Name: database_branches_project_source_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_branches_project_source_idx" ON database_branches USING btree (project_id, source_database_id);

--> statement-breakpoint

--
-- Name: database_branches_source_name_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "database_branches_source_name_uidx" ON database_branches USING btree (source_database_id, name) WHERE (deleted_at IS NULL);

--> statement-breakpoint

--
-- Name: database_branches_status_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_branches_status_expires_idx" ON database_branches USING btree (status, expires_at);

--> statement-breakpoint

--
-- Name: database_operations_database_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_operations_database_created_idx" ON database_operations USING btree (database_id, created_at DESC);

--> statement-breakpoint

--
-- Name: database_operations_database_idempotency_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "database_operations_database_idempotency_uidx" ON database_operations USING btree (database_id, idempotency_key);

--> statement-breakpoint

--
-- Name: database_operations_project_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_operations_project_created_idx" ON database_operations USING btree (project_id, created_at DESC);

--> statement-breakpoint

--
-- Name: database_operations_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_operations_status_created_idx" ON database_operations USING btree (status, created_at);

--> statement-breakpoint

--
-- Name: database_pitr_config_database_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "database_pitr_config_database_uidx" ON database_pitr_config USING btree (database_id);

--> statement-breakpoint

--
-- Name: database_replica_members_database_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_replica_members_database_idx" ON database_replica_members USING btree (database_id);

--> statement-breakpoint

--
-- Name: database_replica_members_service_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "database_replica_members_service_uidx" ON database_replica_members USING btree (replica_set_id, service_name);

--> statement-breakpoint

--
-- Name: database_replica_members_volume_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "database_replica_members_volume_uidx" ON database_replica_members USING btree (replica_set_id, volume_name);

--> statement-breakpoint

--
-- Name: database_replica_set_events_database_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_replica_set_events_database_created_idx" ON database_replica_set_events USING btree (database_id, created_at);

--> statement-breakpoint

--
-- Name: database_replica_set_events_set_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_replica_set_events_set_created_idx" ON database_replica_set_events USING btree (replica_set_id, created_at);

--> statement-breakpoint

--
-- Name: database_replica_sets_database_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "database_replica_sets_database_uidx" ON database_replica_sets USING btree (database_id);

--> statement-breakpoint

--
-- Name: database_replica_sets_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_replica_sets_status_idx" ON database_replica_sets USING btree (status);

--> statement-breakpoint

--
-- Name: database_wal_segments_database_archived_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "database_wal_segments_database_archived_idx" ON database_wal_segments USING btree (database_id, archived_at);

--> statement-breakpoint

--
-- Name: database_wal_segments_timeline_segment_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "database_wal_segments_timeline_segment_uidx" ON database_wal_segments USING btree (database_id, timeline, segment);

--> statement-breakpoint

--
-- Name: deployment_approval_votes_deployment_decided_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_approval_votes_deployment_decided_idx" ON deployment_approval_votes USING btree (deployment_id, decided_at);

--> statement-breakpoint

--
-- Name: deployment_approval_votes_deployment_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "deployment_approval_votes_deployment_user_idx" ON deployment_approval_votes USING btree (deployment_id, user_id);

--> statement-breakpoint

--
-- Name: deployment_approvals_status_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_approvals_status_expires_idx" ON deployment_approvals USING btree (status, expires_at);

--> statement-breakpoint

--
-- Name: deployment_cache_branch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_cache_branch_idx" ON deployment_cache USING btree (branch);

--> statement-breakpoint

--
-- Name: deployment_cache_commit_sha_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_cache_commit_sha_idx" ON deployment_cache USING btree (commit_sha);

--> statement-breakpoint

--
-- Name: deployment_cache_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_cache_project_id_idx" ON deployment_cache USING btree (project_id);

--> statement-breakpoint

--
-- Name: deployment_cache_repo_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_cache_repo_id_idx" ON deployment_cache USING btree (repository_id);

--> statement-breakpoint

--
-- Name: deployment_dead_letter_jobs_moved_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_dead_letter_jobs_moved_idx" ON deployment_dead_letter_jobs USING btree (moved_at);

--> statement-breakpoint

--
-- Name: deployment_jobs_attempt_key_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "deployment_jobs_attempt_key_uidx" ON deployment_jobs USING btree (attempt_key);

--> statement-breakpoint

--
-- Name: deployment_jobs_deployment_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_jobs_deployment_created_idx" ON deployment_jobs USING btree (deployment_id, created_at);

--> statement-breakpoint

--
-- Name: deployment_jobs_idempotency_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_jobs_idempotency_key_idx" ON deployment_jobs USING btree (idempotency_key);

--> statement-breakpoint

--
-- Name: deployment_jobs_queue_job_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_jobs_queue_job_idx" ON deployment_jobs USING btree (queue_job_id);

--> statement-breakpoint

--
-- Name: deployment_jobs_status_available_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_jobs_status_available_idx" ON deployment_jobs USING btree (status, available_at);

--> statement-breakpoint

--
-- Name: deployment_jobs_status_lease_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_jobs_status_lease_idx" ON deployment_jobs USING btree (status, lease_expires_at);

--> statement-breakpoint

--
-- Name: deployment_logs_deployment_timestamp_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_logs_deployment_timestamp_idx" ON deployment_logs USING btree (deployment_id, "timestamp");

--> statement-breakpoint

--
-- Name: deployment_manifests_image_digest_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_manifests_image_digest_idx" ON deployment_manifests USING btree (image_digest);

--> statement-breakpoint

--
-- Name: deployment_manifests_service_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_manifests_service_created_idx" ON deployment_manifests USING btree (service_id, created_at);

--> statement-breakpoint

--
-- Name: deployment_queue_jobs_claim_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_queue_jobs_claim_idx" ON deployment_queue_jobs USING btree (status, available_at);

--> statement-breakpoint

--
-- Name: deployment_queue_jobs_claim_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_queue_jobs_claim_order_idx" ON deployment_queue_jobs USING btree (status, available_at, created_at);

--> statement-breakpoint

--
-- Name: deployment_queue_jobs_deployment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_queue_jobs_deployment_idx" ON deployment_queue_jobs USING btree (deployment_id);

--> statement-breakpoint

--
-- Name: deployment_queue_jobs_idempotency_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "deployment_queue_jobs_idempotency_key_idx" ON deployment_queue_jobs USING btree (idempotency_key);

--> statement-breakpoint

--
-- Name: deployment_queue_jobs_lease_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_queue_jobs_lease_idx" ON deployment_queue_jobs USING btree (status, lease_expires_at);

--> statement-breakpoint

--
-- Name: deployment_queue_jobs_project_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_queue_jobs_project_status_idx" ON deployment_queue_jobs USING btree (project_id, status);

--> statement-breakpoint

--
-- Name: deployment_queue_jobs_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_queue_jobs_status_created_idx" ON deployment_queue_jobs USING btree (status, created_at);

--> statement-breakpoint

--
-- Name: deployment_run_resources_live_owned_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "deployment_run_resources_live_owned_idx" ON deployment_run_resources USING btree (resource_id) WHERE (owned AND (released_at IS NULL));

--> statement-breakpoint

--
-- Name: deployment_run_resources_run_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_run_resources_run_idx" ON deployment_run_resources USING btree (run_id);

--> statement-breakpoint

--
-- Name: deployment_run_resources_run_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "deployment_run_resources_run_key_idx" ON deployment_run_resources USING btree (run_id, dependency_key);

--> statement-breakpoint

--
-- Name: deployment_runs_root_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_runs_root_created_idx" ON deployment_runs USING btree (root_service_id, created_at);

--> statement-breakpoint

--
-- Name: deployment_runs_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_runs_status_created_idx" ON deployment_runs USING btree (status, created_at);

--> statement-breakpoint

--
-- Name: deployment_schedule_states_next_run_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_schedule_states_next_run_at_idx" ON deployment_schedule_states USING btree (next_run_at);

--> statement-breakpoint

--
-- Name: deployment_schedule_states_service_id_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "deployment_schedule_states_service_id_uniq" ON deployment_schedule_states USING btree (service_id);

--> statement-breakpoint

--
-- Name: deployment_trigger_events_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_trigger_events_created_idx" ON deployment_trigger_events USING btree (created_at);

--> statement-breakpoint

--
-- Name: deployment_trigger_events_delivery_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_trigger_events_delivery_idx" ON deployment_trigger_events USING btree (delivery_id);

--> statement-breakpoint

--
-- Name: deployment_trigger_events_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployment_trigger_events_service_idx" ON deployment_trigger_events USING btree (service_id);

--> statement-breakpoint

--
-- Name: deployments_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployments_created_at_idx" ON deployments USING btree (created_at DESC);

--> statement-breakpoint

--
-- Name: deployments_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployments_created_idx" ON deployments USING btree (created_at);

--> statement-breakpoint

--
-- Name: deployments_environment_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployments_environment_created_idx" ON deployments USING btree (environment_id, created_at DESC);

--> statement-breakpoint

--
-- Name: deployments_environment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployments_environment_idx" ON deployments USING btree (environment_id);

--> statement-breakpoint

--
-- Name: deployments_organization_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployments_organization_id_idx" ON deployments USING btree (organization_id);

--> statement-breakpoint

--
-- Name: deployments_service_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployments_service_created_idx" ON deployments USING btree (service_id, created_at);

--> statement-breakpoint

--
-- Name: deployments_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "deployments_status_created_idx" ON deployments USING btree (status, created_at);

--> statement-breakpoint

--
-- Name: docker_image_sboms_deployment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_image_sboms_deployment_idx" ON docker_image_sboms USING btree (deployment_id);

--> statement-breakpoint

--
-- Name: docker_image_sboms_image_digest_format_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "docker_image_sboms_image_digest_format_uidx" ON docker_image_sboms USING btree (image, digest, format);

--> statement-breakpoint

--
-- Name: docker_image_sboms_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_image_sboms_service_idx" ON docker_image_sboms USING btree (service_id);

--> statement-breakpoint

--
-- Name: docker_image_sboms_verified_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_image_sboms_verified_idx" ON docker_image_sboms USING btree (verified_at);

--> statement-breakpoint

--
-- Name: docker_image_security_lifecycle_identifier_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "docker_image_security_lifecycle_identifier_uidx" ON docker_image_security_lifecycle USING btree (image_identifier_normalized);

--> statement-breakpoint

--
-- Name: docker_image_security_lifecycle_last_seen_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_image_security_lifecycle_last_seen_idx" ON docker_image_security_lifecycle USING btree (last_seen_at);

--> statement-breakpoint

--
-- Name: docker_image_security_lifecycle_state_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_image_security_lifecycle_state_idx" ON docker_image_security_lifecycle USING btree (lifecycle_state);

--> statement-breakpoint

--
-- Name: docker_image_security_scan_history_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_image_security_scan_history_created_idx" ON docker_image_security_scan_history USING btree (created_at);

--> statement-breakpoint

--
-- Name: docker_image_security_scan_history_generation_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_image_security_scan_history_generation_idx" ON docker_image_security_scan_history USING btree (image_identifier_normalized, image_generation);

--> statement-breakpoint

--
-- Name: docker_image_security_scan_history_identifier_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_image_security_scan_history_identifier_idx" ON docker_image_security_scan_history USING btree (image_identifier_normalized);

--> statement-breakpoint

--
-- Name: docker_image_security_scan_history_scan_hash_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "docker_image_security_scan_history_scan_hash_uidx" ON docker_image_security_scan_history USING btree (scan_hash);

--> statement-breakpoint

--
-- Name: docker_image_security_scans_identifier_generation_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "docker_image_security_scans_identifier_generation_uidx" ON docker_image_security_scans USING btree (image_identifier_normalized, image_generation);

--> statement-breakpoint

--
-- Name: docker_image_security_scans_image_identifier_generation_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_image_security_scans_image_identifier_generation_idx" ON docker_image_security_scans USING btree (image_identifier_normalized, image_generation);

--> statement-breakpoint

--
-- Name: docker_image_security_scans_image_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_image_security_scans_image_idx" ON docker_image_security_scans USING btree (image_id);

--> statement-breakpoint

--
-- Name: docker_image_security_scans_last_updated_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_image_security_scans_last_updated_idx" ON docker_image_security_scans USING btree (last_updated);

--> statement-breakpoint

--
-- Name: docker_runtime_activities_category_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_runtime_activities_category_idx" ON docker_runtime_activities USING btree (category);

--> statement-breakpoint

--
-- Name: docker_runtime_activities_fingerprint_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "docker_runtime_activities_fingerprint_uidx" ON docker_runtime_activities USING btree (event_fingerprint);

--> statement-breakpoint

--
-- Name: docker_runtime_activities_flow_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_runtime_activities_flow_idx" ON docker_runtime_activities USING btree (flow_id);

--> statement-breakpoint

--
-- Name: docker_runtime_activities_occurred_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_runtime_activities_occurred_idx" ON docker_runtime_activities USING btree (occurred_at);

--> statement-breakpoint

--
-- Name: docker_runtime_activities_source_action_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_runtime_activities_source_action_idx" ON docker_runtime_activities USING btree (source, action);

--> statement-breakpoint

--
-- Name: docker_runtime_activities_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "docker_runtime_activities_status_idx" ON docker_runtime_activities USING btree (status);

--> statement-breakpoint

--
-- Name: edge_function_deployments_function_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "edge_function_deployments_function_created_idx" ON edge_function_deployments USING btree (function_id, created_at DESC);

--> statement-breakpoint

--
-- Name: edge_function_versions_function_version_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "edge_function_versions_function_version_uq" ON edge_function_versions USING btree (function_id, version);

--> statement-breakpoint

--
-- Name: edge_functions_org_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "edge_functions_org_created_idx" ON edge_functions USING btree (organization_id, created_at);

--> statement-breakpoint

--
-- Name: edge_functions_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "edge_functions_project_idx" ON edge_functions USING btree (project_id);

--> statement-breakpoint

--
-- Name: edge_functions_project_slug_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "edge_functions_project_slug_uq" ON edge_functions USING btree (project_id, slug);

--> statement-breakpoint

--
-- Name: edge_functions_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "edge_functions_service_idx" ON edge_functions USING btree (service_id);

--> statement-breakpoint

--
-- Name: feature_flag_events_flag_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "feature_flag_events_flag_created_idx" ON feature_flag_events USING btree (flag_id, created_at DESC);

--> statement-breakpoint

--
-- Name: feature_flags_org_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "feature_flags_org_key_idx" ON feature_flags USING btree (organization_id, key);

--> statement-breakpoint

--
-- Name: feature_flags_org_key_scope_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "feature_flags_org_key_scope_uidx" ON feature_flags USING btree (organization_id, key, scope_kind, scope_ref);

--> statement-breakpoint

--
-- Name: feature_flags_org_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "feature_flags_org_project_idx" ON feature_flags USING btree (organization_id, project_id);

--> statement-breakpoint

--
-- Name: ipm_image_project_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ipm_image_project_uidx" ON image_project_membership USING btree (image_identifier_normalized, project_id);

--> statement-breakpoint

--
-- Name: kubernetes_clusters_default_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "kubernetes_clusters_default_unique" ON kubernetes_clusters USING btree (default_cluster) WHERE (default_cluster = true);

--> statement-breakpoint

--
-- Name: kubernetes_clusters_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "kubernetes_clusters_name_unique" ON kubernetes_clusters USING btree (name);

--> statement-breakpoint

--
-- Name: kubernetes_clusters_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "kubernetes_clusters_status_idx" ON kubernetes_clusters USING btree (status);

--> statement-breakpoint

--
-- Name: local_build_cache_cache_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "local_build_cache_cache_key_idx" ON local_build_cache USING btree (cache_key);

--> statement-breakpoint

--
-- Name: local_build_cache_node_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "local_build_cache_node_idx" ON local_build_cache USING btree (node_id);

--> statement-breakpoint

--
-- Name: local_queue_jobs_deployment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "local_queue_jobs_deployment_idx" ON local_queue_jobs USING btree (deployment_run_id);

--> statement-breakpoint

--
-- Name: local_queue_jobs_node_state_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "local_queue_jobs_node_state_idx" ON local_queue_jobs USING btree (node_id, state);

--> statement-breakpoint

--
-- Name: local_runtime_processes_node_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "local_runtime_processes_node_status_idx" ON local_runtime_processes USING btree (node_id, status);

--> statement-breakpoint

--
-- Name: local_runtime_processes_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "local_runtime_processes_service_idx" ON local_runtime_processes USING btree (service_id);

--> statement-breakpoint

--
-- Name: log_drain_deliveries_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "log_drain_deliveries_created_idx" ON log_drain_deliveries USING btree (created_at);

--> statement-breakpoint

--
-- Name: log_drain_deliveries_drain_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "log_drain_deliveries_drain_created_idx" ON log_drain_deliveries USING btree (drain_id, created_at);

--> statement-breakpoint

--
-- Name: log_drains_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "log_drains_enabled_idx" ON log_drains USING btree (enabled);

--> statement-breakpoint

--
-- Name: managed_databases_service_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "managed_databases_service_uidx" ON managed_databases USING btree (service_id);

--> statement-breakpoint

--
-- Name: managed_databases_volume_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "managed_databases_volume_uidx" ON managed_databases USING btree (volume_name);

--> statement-breakpoint

--
-- Name: metering_rollups_bucket_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "metering_rollups_bucket_idx" ON metering_rollups USING btree (resolution, bucket_start);

--> statement-breakpoint

--
-- Name: metering_rollups_bucket_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "metering_rollups_bucket_uniq" ON metering_rollups USING btree (resolution, service_id, environment, bucket_start);

--> statement-breakpoint

--
-- Name: metering_rollups_project_resolution_bucket_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "metering_rollups_project_resolution_bucket_idx" ON metering_rollups USING btree (project_id, resolution, bucket_start);

--> statement-breakpoint

--
-- Name: metering_samples_project_sampled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "metering_samples_project_sampled_idx" ON metering_samples USING btree (project_id, sampled_at);

--> statement-breakpoint

--
-- Name: metering_samples_sampled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "metering_samples_sampled_idx" ON metering_samples USING btree (sampled_at);

--> statement-breakpoint

--
-- Name: metering_samples_service_env_node_sampled_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "metering_samples_service_env_node_sampled_uniq" ON metering_samples USING btree (service_id, environment, node_id, sampled_at);

--> statement-breakpoint

--
-- Name: project_registry_credentials_project_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "project_registry_credentials_project_created_idx" ON project_registry_credentials USING btree (project_id, created_at);

--> statement-breakpoint

--
-- Name: project_registry_credentials_project_host_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "project_registry_credentials_project_host_unique" ON project_registry_credentials USING btree (project_id, host);

--> statement-breakpoint

--
-- Name: request_captures_captured_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "request_captures_captured_idx" ON request_captures USING btree (captured_at);

--> statement-breakpoint

--
-- Name: request_events_fingerprint_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "request_events_fingerprint_uniq" ON request_events USING btree (fingerprint);

--> statement-breakpoint

--
-- Name: request_events_host_occurred_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "request_events_host_occurred_idx" ON request_events USING btree (host, occurred_at);

--> statement-breakpoint

--
-- Name: request_events_occurred_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "request_events_occurred_idx" ON request_events USING btree (occurred_at);

--> statement-breakpoint

--
-- Name: request_events_status_occurred_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "request_events_status_occurred_idx" ON request_events USING btree (status, occurred_at);

--> statement-breakpoint

--
-- Name: runbook_action_runs_run_position_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbook_action_runs_run_position_idx" ON runbook_action_runs USING btree (run_id, "position");

--> statement-breakpoint

--
-- Name: runbook_action_runs_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbook_action_runs_status_idx" ON runbook_action_runs USING btree (status);

--> statement-breakpoint

--
-- Name: runbook_actions_runbook_position_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "runbook_actions_runbook_position_uq" ON runbook_actions USING btree (runbook_id, "position");

--> statement-breakpoint

--
-- Name: runbook_approvals_run_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "runbook_approvals_run_uq" ON runbook_approvals USING btree (run_id);

--> statement-breakpoint

--
-- Name: runbook_approvals_runbook_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbook_approvals_runbook_created_idx" ON runbook_approvals USING btree (runbook_id, created_at);

--> statement-breakpoint

--
-- Name: runbook_approvals_status_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbook_approvals_status_expires_idx" ON runbook_approvals USING btree (status, expires_at);

--> statement-breakpoint

--
-- Name: runbook_events_run_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbook_events_run_id_idx" ON runbook_events USING btree (run_id, id);

--> statement-breakpoint

--
-- Name: runbook_events_runbook_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbook_events_runbook_id_idx" ON runbook_events USING btree (runbook_id, id);

--> statement-breakpoint

--
-- Name: runbook_runs_organization_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbook_runs_organization_idx" ON runbook_runs USING btree (organization_id);

--> statement-breakpoint

--
-- Name: runbook_runs_runbook_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbook_runs_runbook_created_idx" ON runbook_runs USING btree (runbook_id, created_at);

--> statement-breakpoint

--
-- Name: runbook_runs_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbook_runs_status_created_idx" ON runbook_runs USING btree (status, created_at);

--> statement-breakpoint

--
-- Name: runbooks_org_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbooks_org_created_idx" ON runbooks USING btree (organization_id, created_at);

--> statement-breakpoint

--
-- Name: runbooks_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbooks_project_idx" ON runbooks USING btree (project_id);

--> statement-breakpoint

--
-- Name: runbooks_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbooks_service_idx" ON runbooks USING btree (service_id);

--> statement-breakpoint

--
-- Name: runbooks_trigger_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runbooks_trigger_enabled_idx" ON runbooks USING btree (trigger_kind, enabled);

--> statement-breakpoint

--
-- Name: runtime_logs_container_occurred_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runtime_logs_container_occurred_idx" ON runtime_logs USING btree (container_id, occurred_at);

--> statement-breakpoint

--
-- Name: runtime_logs_deployment_occurred_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runtime_logs_deployment_occurred_idx" ON runtime_logs USING btree (deployment_id, occurred_at);

--> statement-breakpoint

--
-- Name: runtime_logs_fingerprint_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "runtime_logs_fingerprint_uniq" ON runtime_logs USING btree (fingerprint);

--> statement-breakpoint

--
-- Name: runtime_logs_occurred_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runtime_logs_occurred_idx" ON runtime_logs USING btree (occurred_at);

--> statement-breakpoint

--
-- Name: runtime_logs_service_occurred_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "runtime_logs_service_occurred_idx" ON runtime_logs USING btree (service_id, occurred_at);

--> statement-breakpoint

--
-- Name: schedule_run_attempts_run_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "schedule_run_attempts_run_created_idx" ON schedule_run_attempts USING btree (run_id, created_at);

--> statement-breakpoint

--
-- Name: schedule_run_attempts_run_step_attempt_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "schedule_run_attempts_run_step_attempt_uidx" ON schedule_run_attempts USING btree (run_id, step_name, attempt);

--> statement-breakpoint

--
-- Name: schedule_run_logs_run_sequence_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "schedule_run_logs_run_sequence_idx" ON schedule_run_logs USING btree (run_id, sequence);

--> statement-breakpoint

--
-- Name: schedule_run_logs_run_sequence_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "schedule_run_logs_run_sequence_uidx" ON schedule_run_logs USING btree (run_id, sequence);

--> statement-breakpoint

--
-- Name: secret_leases_policy_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "secret_leases_policy_expires_idx" ON secret_leases USING btree (policy_id, expires_at);

--> statement-breakpoint

--
-- Name: secret_leases_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "secret_leases_status_idx" ON secret_leases USING btree (status);

--> statement-breakpoint

--
-- Name: secret_rotation_policies_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "secret_rotation_policies_due_idx" ON secret_rotation_policies USING btree (status, next_rotation_at);

--> statement-breakpoint

--
-- Name: secret_rotation_policies_target_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "secret_rotation_policies_target_idx" ON secret_rotation_policies USING btree (target_kind);

--> statement-breakpoint

--
-- Name: secret_rotation_runs_policy_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "secret_rotation_runs_policy_created_idx" ON secret_rotation_runs USING btree (policy_id, created_at);

--> statement-breakpoint

--
-- Name: service_schedule_runs_schedule_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_schedule_runs_schedule_created_idx" ON service_schedule_runs USING btree (schedule_id, created_at);

--> statement-breakpoint

--
-- Name: service_schedule_runs_schedule_slot_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "service_schedule_runs_schedule_slot_uidx" ON service_schedule_runs USING btree (schedule_id, scheduled_for) WHERE (scheduled_for IS NOT NULL);

--> statement-breakpoint

--
-- Name: service_schedule_runs_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_schedule_runs_status_idx" ON service_schedule_runs USING btree (status);

--> statement-breakpoint

--
-- Name: service_schedules_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_schedules_enabled_idx" ON service_schedules USING btree (enabled);

--> statement-breakpoint

--
-- Name: service_schedules_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_schedules_service_idx" ON service_schedules USING btree (service_id);

--> statement-breakpoint

--
-- Name: service_schedules_service_name_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "service_schedules_service_name_uniq" ON service_schedules USING btree (service_id, name);

--> statement-breakpoint

--
-- Name: storage_bucket_usage_samples_bucket_measured_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "storage_bucket_usage_samples_bucket_measured_idx" ON storage_bucket_usage_samples USING btree (bucket_id, measured_at DESC);

--> statement-breakpoint

--
-- Name: storage_buckets_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "storage_buckets_name_key" ON storage_buckets USING btree (name);

--> statement-breakpoint

--
-- Name: storage_buckets_project_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "storage_buckets_project_status_idx" ON storage_buckets USING btree (project_id, status);

--> statement-breakpoint

--
-- Name: webhook_deliveries_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "webhook_deliveries_created_idx" ON webhook_deliveries USING btree (created_at);

--> statement-breakpoint

--
-- Name: webhook_deliveries_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "webhook_deliveries_due_idx" ON webhook_deliveries USING btree (status, next_attempt_at);

--> statement-breakpoint

--
-- Name: webhook_deliveries_subscription_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "webhook_deliveries_subscription_created_idx" ON webhook_deliveries USING btree (subscription_id, created_at);

--> statement-breakpoint

--
-- Name: webhook_deliveries_subscription_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "webhook_deliveries_subscription_event_idx" ON webhook_deliveries USING btree (subscription_id, event_id);

--> statement-breakpoint

--
-- Name: webhook_delivery_attempts_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "webhook_delivery_attempts_created_idx" ON webhook_delivery_attempts USING btree (created_at);

--> statement-breakpoint

--
-- Name: webhook_delivery_attempts_delivery_attempt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "webhook_delivery_attempts_delivery_attempt_idx" ON webhook_delivery_attempts USING btree (delivery_id, attempt);

--> statement-breakpoint

--
-- Name: webhook_subscriptions_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "webhook_subscriptions_enabled_idx" ON webhook_subscriptions USING btree (enabled, active);

--> statement-breakpoint

--
-- Name: workload_egress_enforcements_applied_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "workload_egress_enforcements_applied_idx" ON workload_egress_enforcements USING btree (applied_at);

--> statement-breakpoint

--
-- Name: workload_egress_enforcements_chain_node_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "workload_egress_enforcements_chain_node_uidx" ON workload_egress_enforcements USING btree (chain, node_id);

--> statement-breakpoint

--
-- Name: workload_egress_enforcements_deployment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "workload_egress_enforcements_deployment_idx" ON workload_egress_enforcements USING btree (deployment_id);

--> statement-breakpoint

--
-- Name: workload_egress_enforcements_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "workload_egress_enforcements_project_idx" ON workload_egress_enforcements USING btree (project_id);

--> statement-breakpoint

--
-- Name: workload_egress_enforcements_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "workload_egress_enforcements_service_idx" ON workload_egress_enforcements USING btree (service_id);

--> statement-breakpoint

--
-- Name: workload_egress_enforcements_state_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "workload_egress_enforcements_state_idx" ON workload_egress_enforcements USING btree (state);

--> statement-breakpoint

--
-- Name: deployments deployments_organization_id_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER deployments_organization_id_trigger BEFORE INSERT OR UPDATE ON deployments FOR EACH ROW EXECUTE FUNCTION stamp_deployment_organization_id();

--> statement-breakpoint

--
-- Name: event_consumer_cursors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "event_consumer_cursors" (
	"consumer" text NOT NULL,
	"stream" text DEFAULT '*'::text NOT NULL,
	"last_outbox_id" uuid,
	"last_created_at" timestamp with time zone,
	"last_event_id" uuid,
	"delivered_count" bigint DEFAULT 0 NOT NULL,
	"failure_count" bigint DEFAULT 0 NOT NULL,
	"last_error" text,
	"last_failure_at" timestamp with time zone,
	"dead_letter_count" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: event_consumer_dead_letters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "event_consumer_dead_letters" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"consumer" text NOT NULL,
	"stream" text DEFAULT '*'::text NOT NULL,
	"outbox_id" uuid NOT NULL,
	"event_id" uuid,
	"topic" text NOT NULL,
	"error" text NOT NULL,
	"attempts" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: event_consumer_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "event_consumer_deliveries" (
	"outbox_id" uuid NOT NULL,
	"consumer" text NOT NULL,
	"delivered_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: local_event_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "local_event_outbox" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"topic" text NOT NULL,
	"payload" jsonb NOT NULL,
	"state" local_outbox_state DEFAULT 'pending'::local_outbox_state NOT NULL,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"next_retry_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"event_id" uuid,
	"locked_until" timestamp
);

--> statement-breakpoint

--
-- Name: event_consumer_cursors event_consumer_cursors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "event_consumer_cursors"
    ADD CONSTRAINT "event_consumer_cursors_pkey" PRIMARY KEY (consumer, stream);

--> statement-breakpoint

--
-- Name: event_consumer_dead_letters event_consumer_dead_letters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "event_consumer_dead_letters"
    ADD CONSTRAINT "event_consumer_dead_letters_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: local_event_outbox local_event_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "local_event_outbox"
    ADD CONSTRAINT "local_event_outbox_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: event_consumer_dead_letters_consumer_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "event_consumer_dead_letters_consumer_created_idx" ON event_consumer_dead_letters USING btree (consumer, created_at);

--> statement-breakpoint

--
-- Name: event_consumer_dead_letters_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "event_consumer_dead_letters_key" ON event_consumer_dead_letters USING btree (consumer, outbox_id);

--> statement-breakpoint

--
-- Name: event_consumer_deliveries_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "event_consumer_deliveries_key" ON event_consumer_deliveries USING btree (outbox_id, consumer);

--> statement-breakpoint

--
-- Name: local_event_outbox_claim_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "local_event_outbox_claim_idx" ON local_event_outbox USING btree (node_id, state, next_retry_at, created_at);

--> statement-breakpoint

--
-- Name: local_event_outbox_event_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "local_event_outbox_event_id_key" ON local_event_outbox USING btree (event_id) WHERE (event_id IS NOT NULL);

--> statement-breakpoint

--
-- Name: local_event_outbox_node_state_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "local_event_outbox_node_state_idx" ON local_event_outbox USING btree (node_id, state);

--> statement-breakpoint

--
-- Name: local_event_outbox_topic_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "local_event_outbox_topic_idx" ON local_event_outbox USING btree (topic);
