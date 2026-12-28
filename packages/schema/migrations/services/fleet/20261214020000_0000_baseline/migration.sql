-- Baseline of the fleet service's OWN database (database-per-service).
-- Generated from the real global schema, restricted to tables owned by fleet.
-- Cross-database references are removed; infrastructure tables follow.

CREATE TYPE "analytics_report_config_schedule" AS ENUM ('none', 'daily', 'weekly', 'monthly');

--> statement-breakpoint

CREATE TYPE "analytics_report_format" AS ENUM ('json', 'pdf', 'csv');

--> statement-breakpoint

CREATE TYPE "analytics_report_status" AS ENUM ('pending', 'generating', 'completed', 'failed');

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
-- Name: bitbucket_apps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "bitbucket_apps" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"workspace" text NOT NULL,
	"username" text,
	"auth_type" text DEFAULT 'app_password'::text NOT NULL,
	"access_token" text NOT NULL,
	"webhook_secret" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint

--
-- Name: bitbucket_webhook_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "bitbucket_webhook_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"bitbucket_app_id" uuid,
	"event" text NOT NULL,
	"delivery_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"processed" boolean DEFAULT false NOT NULL,
	"processed_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint

--
-- Name: cloud_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cloud_accounts" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"label" text NOT NULL,
	"api_token" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: cloud_servers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cloud_servers" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_server_id" text,
	"name" text NOT NULL,
	"region" text NOT NULL,
	"size" text NOT NULL,
	"image" text NOT NULL,
	"ssh_key_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'requested'::text NOT NULL,
	"last_error" text,
	"ipv4" text,
	"ipv6" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"destroyed_at" timestamp with time zone
);

--> statement-breakpoint

--
-- Name: cluster_admission_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cluster_admission_requests" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"status" cluster_admission_request_status DEFAULT 'pending'::cluster_admission_request_status NOT NULL,
	"requested_server_node_id" text,
	"decision_server_node_id" text,
	"requested_cpu_millicores" integer DEFAULT 0 NOT NULL,
	"requested_memory_mb" integer DEFAULT 0 NOT NULL,
	"requested_services" integer DEFAULT 1 NOT NULL,
	"requester_user_id" text,
	"requester_note" text,
	"reviewed_by_user_id" text,
	"reviewer_note" text,
	"reviewed_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: cluster_join_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cluster_join_grants" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"grant_token_hash" text NOT NULL,
	"status" cluster_join_grant_status DEFAULT 'issued'::cluster_join_grant_status NOT NULL,
	"issued_by_user_id" text,
	"target_node_id" text,
	"expires_at" timestamp NOT NULL,
	"used_at" timestamp,
	"revoked_at" timestamp,
	"metadata" jsonb,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: cluster_migration_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cluster_migration_state" (
	"id" integer DEFAULT 1 NOT NULL,
	"cluster_schema_version" text NOT NULL,
	"required_app_version" text NOT NULL,
	"consensus_node_ids" jsonb NOT NULL,
	"record_version" integer DEFAULT 1 NOT NULL,
	"last_consensus_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: cluster_node_metrics; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cluster_node_metrics" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"metrics" jsonb NOT NULL,
	"metric_version" integer DEFAULT 1 NOT NULL,
	"reported_at" timestamp NOT NULL,
	"expires_at" timestamp,
	"created_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: cluster_nodes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cluster_nodes" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"node_id" text NOT NULL,
	"server_url" text NOT NULL,
	"display_name" text,
	"status" cluster_node_status DEFAULT 'active'::cluster_node_status NOT NULL,
	"healthy" boolean DEFAULT true NOT NULL,
	"capabilities" jsonb,
	"max_cpu_millicores" integer,
	"max_memory_mb" integer,
	"metadata" jsonb,
	"enrolled_at" timestamp NOT NULL,
	"last_seen_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"swarm_node_id" text
);

--> statement-breakpoint

--
-- Name: cluster_server_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cluster_server_allocations" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"server_node_id" text NOT NULL,
	"allocation_mode" cluster_allocation_mode DEFAULT 'shared_slice'::cluster_allocation_mode NOT NULL,
	"cpu_millicores" integer DEFAULT 0 NOT NULL,
	"memory_mb" integer DEFAULT 0 NOT NULL,
	"max_services" integer,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: cluster_signing_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cluster_signing_keys" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"kid" text NOT NULL,
	"algorithm" text DEFAULT 'HS256'::text NOT NULL,
	"status" cluster_signing_key_status DEFAULT 'active'::cluster_signing_key_status NOT NULL,
	"secret_material" text NOT NULL,
	"public_jwk" jsonb,
	"activated_at" timestamp NOT NULL,
	"expires_at" timestamp,
	"rotated_at" timestamp,
	"revoked_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: dns_providers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "dns_providers" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"provider_type" text NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"credentials" text NOT NULL,
	"config" jsonb NOT NULL,
	"features" jsonb NOT NULL,
	"state" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: git_provider_connections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "git_provider_connections" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"provider" text NOT NULL,
	"base_url" text NOT NULL,
	"auth_kind" text NOT NULL,
	"account_login" text,
	"username" text,
	"app_id" text,
	"client_id" text,
	"installation_id" text,
	"private_key" text,
	"client_secret" text,
	"access_token" text,
	"webhook_secret" text,
	"webhook_id" text,
	"webhook_url" text,
	"legacy_app_id" text,
	"capabilities" jsonb DEFAULT '{"checkRuns": false, "branchRead": false, "statusWrite": false, "repositoryRead": false, "webhookRegistration": false}'::jsonb NOT NULL,
	"status" text DEFAULT 'not_configured'::text NOT NULL,
	"status_detail" text,
	"last_probed_at" timestamp with time zone,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "git_provider_connections_auth_kind_check" CHECK ((auth_kind = ANY (ARRAY['app'::text, 'token'::text, 'app_password'::text]))),
	CONSTRAINT "git_provider_connections_provider_check" CHECK ((provider = ANY (ARRAY['github'::text, 'gitlab'::text, 'bitbucket'::text, 'gitea'::text]))),
	CONSTRAINT "git_provider_connections_status_check" CHECK ((status = ANY (ARRAY['connected'::text, 'not_configured'::text, 'unauthorized'::text, 'error'::text])))
);

--> statement-breakpoint

--
-- Name: gitea_apps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "gitea_apps" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"username" text,
	"access_token" text NOT NULL,
	"webhook_secret" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint

--
-- Name: gitea_webhook_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "gitea_webhook_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"gitea_app_id" uuid,
	"event" text NOT NULL,
	"delivery_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"processed" boolean DEFAULT false NOT NULL,
	"processed_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint

--
-- Name: github_apps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "github_apps" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"app_id" text NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" text NOT NULL,
	"private_key" text NOT NULL,
	"webhook_secret" text NOT NULL,
	"installation_id" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint

--
-- Name: github_deployment_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "github_deployment_rules" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"priority" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"event" text NOT NULL,
	"branch_pattern" text,
	"tag_pattern" text,
	"path_conditions" jsonb,
	"custom_condition" text,
	"action" text NOT NULL,
	"deployment_strategy" deployment_strategy,
	"custom_strategy_script" text,
	"bypass_cache" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"release_pattern" text,
	"schedule" jsonb,
	"trigger_state" jsonb
);

--> statement-breakpoint

--
-- Name: github_installations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "github_installations" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"installation_id" integer NOT NULL,
	"account_login" text NOT NULL,
	"account_type" text NOT NULL,
	"account_avatar_url" text,
	"repositories_count" integer DEFAULT 0,
	"app_id" text,
	"private_key" text,
	"client_id" text,
	"client_secret" text,
	"webhook_secret" text,
	"permissions" jsonb,
	"access_token_url" text,
	"html_url" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_synced_at" timestamp,
	"metadata" jsonb,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: github_preview_deployments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "github_preview_deployments" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"repository_id" text NOT NULL,
	"pr_number" integer NOT NULL,
	"branch" text NOT NULL,
	"deployment_id" uuid,
	"service_name" text NOT NULL,
	"url" text,
	"status" preview_deployment_status DEFAULT 'pending'::preview_deployment_status NOT NULL,
	"last_activity_at" timestamp with time zone NOT NULL,
	"auto_delete_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint

--
-- Name: github_repositories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "github_repositories" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"installation_id" uuid NOT NULL,
	"repository_id" integer NOT NULL,
	"name" text NOT NULL,
	"full_name" text NOT NULL,
	"private" boolean NOT NULL,
	"html_url" text NOT NULL,
	"description" text,
	"default_branch" text NOT NULL,
	"language" text,
	"forks_count" integer DEFAULT 0,
	"stargazers_count" integer DEFAULT 0,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_synced_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: github_repository_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "github_repository_configs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"github_app_id" uuid NOT NULL,
	"repository_id" text NOT NULL,
	"repository_full_name" text NOT NULL,
	"base_path" text DEFAULT '/'::text,
	"watch_paths" jsonb DEFAULT '[]'::jsonb,
	"ignore_paths" jsonb DEFAULT '[]'::jsonb,
	"cache_strategy" cache_strategy DEFAULT 'strict'::cache_strategy NOT NULL,
	"auto_deploy_enabled" boolean DEFAULT true NOT NULL,
	"deployment_strategy" deployment_strategy DEFAULT 'standard'::deployment_strategy NOT NULL,
	"custom_strategy_script" text,
	"preview_deployments_enabled" boolean DEFAULT false NOT NULL,
	"preview_branch_pattern" text DEFAULT '*'::text,
	"preview_auto_delete" boolean DEFAULT true NOT NULL,
	"preview_auto_delete_after_days" integer DEFAULT 7,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint

--
-- Name: github_webhook_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "github_webhook_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"github_app_id" uuid,
	"event" text NOT NULL,
	"delivery_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"processed" boolean DEFAULT false NOT NULL,
	"processed_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint

--
-- Name: gitlab_apps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "gitlab_apps" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"access_token" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"webhook_secret" text
);

--> statement-breakpoint

--
-- Name: gitlab_webhook_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "gitlab_webhook_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"gitlab_app_id" uuid,
	"event" text NOT NULL,
	"delivery_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"processed" boolean DEFAULT false NOT NULL,
	"processed_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone NOT NULL
);

--> statement-breakpoint

--
-- Name: ingress_config_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ingress_config_snapshots" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"env_kind" text NOT NULL,
	"hash" text NOT NULL,
	"content" jsonb NOT NULL,
	"reason" text NOT NULL,
	"actor" text,
	"source" text DEFAULT 'publish'::text NOT NULL,
	"restored_from" uuid,
	"active" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ingress_config_snapshots_env_kind_check" CHECK ((env_kind = ANY (ARRAY['production'::text, 'staging'::text, 'development'::text, 'custom'::text]))),
	CONSTRAINT "ingress_config_snapshots_source_check" CHECK ((source = ANY (ARRAY['publish'::text, 'rollback'::text, 'backfill'::text])))
);

--> statement-breakpoint

--
-- Name: ingress_lane_publications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ingress_lane_publications" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"env_kind" text NOT NULL,
	"lane" text NOT NULL,
	"hash" text NOT NULL,
	"document" jsonb NOT NULL,
	"reason" text NOT NULL,
	"actor" text,
	"active" boolean DEFAULT true NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ingress_lane_publications_lane_check" CHECK ((lane = ANY (ARRAY['local'::text, 'private'::text, 'public'::text])))
);

--> statement-breakpoint

--
-- Name: ingress_routes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ingress_routes" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"owner" text DEFAULT 'operator'::text NOT NULL,
	"source" text NOT NULL,
	"source_ref" text,
	"service_id" uuid NOT NULL,
	"port" integer,
	"protocol" text DEFAULT 'http'::text NOT NULL,
	"matcher" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"priority" integer,
	"chains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tls" text DEFAULT 'inherit'::text NOT NULL,
	"redirects" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"split" jsonb,
	"visibility" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"external_url" text,
	CONSTRAINT "ingress_routes_external_split_check" CHECK (((external_url IS NULL) OR (split IS NULL))),
	CONSTRAINT "ingress_routes_external_url_check" CHECK (((external_url IS NULL) OR (external_url ~* '^https?://'::text))),
	CONSTRAINT "ingress_routes_owner_check" CHECK ((owner = ANY (ARRAY['operator'::text, 'generated'::text]))),
	CONSTRAINT "ingress_routes_port_check" CHECK (((port IS NULL) OR ((port >= 1) AND (port <= 65535)))),
	CONSTRAINT "ingress_routes_priority_check" CHECK (((priority IS NULL) OR (priority >= 1))),
	CONSTRAINT "ingress_routes_protocol_check" CHECK ((protocol = ANY (ARRAY['http'::text, 'https'::text, 'udp'::text]))),
	CONSTRAINT "ingress_routes_source_check" CHECK ((source = ANY (ARRAY['platform'::text, 'mapping'::text, 'deploy'::text, 'preview'::text]))),
	CONSTRAINT "ingress_routes_source_ref_check" CHECK (((source = 'platform'::text) OR (source_ref IS NOT NULL))),
	CONSTRAINT "ingress_routes_split_check" CHECK (((split IS NULL) OR (jsonb_array_length((split -> 'backends'::text)) >= 2))),
	CONSTRAINT "ingress_routes_target_check" CHECK ((((external_url IS NULL) AND (port IS NOT NULL)) OR ((external_url IS NOT NULL) AND (port IS NULL)))),
	CONSTRAINT "ingress_routes_tls_check" CHECK ((tls = ANY (ARRAY['inherit'::text, 'acme'::text, 'edge'::text, 'none'::text]))),
	CONSTRAINT "ingress_routes_visibility_check" CHECK ((visibility = ANY (ARRAY['private'::text, 'public'::text])))
);

--> statement-breakpoint

--
-- Name: middleware_chain_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "middleware_chain_entries" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"chain_id" uuid NOT NULL,
	"definition_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "middleware_chain_entries_position_check" CHECK (("position" >= 0))
);

--> statement-breakpoint

--
-- Name: middleware_chains; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "middleware_chains" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"scope_kind" text DEFAULT 'global'::text NOT NULL,
	"group_id" uuid,
	"service_id" uuid,
	"owner" text DEFAULT 'operator'::text NOT NULL,
	"description" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "middleware_chains_owner_check" CHECK ((owner = ANY (ARRAY['operator'::text, 'generated'::text]))),
	CONSTRAINT "middleware_chains_scope_check" CHECK ((((scope_kind = 'global'::text) AND (group_id IS NULL) AND (service_id IS NULL)) OR ((scope_kind = 'group'::text) AND (group_id IS NOT NULL) AND (service_id IS NULL)) OR ((scope_kind = 'service'::text) AND (service_id IS NOT NULL) AND (group_id IS NULL))))
);

--> statement-breakpoint

--
-- Name: middleware_definitions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "middleware_definitions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"kind_version" integer DEFAULT 1 NOT NULL,
	"scope_kind" text DEFAULT 'global'::text NOT NULL,
	"group_id" uuid,
	"service_id" uuid,
	"owner" text DEFAULT 'operator'::text NOT NULL,
	"description" text,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "middleware_definitions_kind_version_check" CHECK ((kind_version >= 1)),
	CONSTRAINT "middleware_definitions_owner_check" CHECK ((owner = ANY (ARRAY['operator'::text, 'generated'::text]))),
	CONSTRAINT "middleware_definitions_row_version_check" CHECK ((row_version >= 1)),
	CONSTRAINT "middleware_definitions_scope_check" CHECK ((((scope_kind = 'global'::text) AND (group_id IS NULL) AND (service_id IS NULL)) OR ((scope_kind = 'group'::text) AND (group_id IS NOT NULL) AND (service_id IS NULL)) OR ((scope_kind = 'service'::text) AND (service_id IS NOT NULL) AND (group_id IS NULL))))
);

--> statement-breakpoint

--
-- Name: middleware_values; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "middleware_values" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"definition_id" uuid NOT NULL,
	"scope_kind" text NOT NULL,
	"group_id" uuid,
	"service_id" uuid,
	"env_kind" text,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"enforced" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "middleware_values_env_kind_check" CHECK (((env_kind IS NULL) OR (env_kind = ANY (ARRAY['production'::text, 'staging'::text, 'development'::text, 'custom'::text])))),
	CONSTRAINT "middleware_values_scope_check" CHECK ((((scope_kind = 'global'::text) AND (group_id IS NULL) AND (service_id IS NULL)) OR ((scope_kind = 'group'::text) AND (group_id IS NOT NULL) AND (service_id IS NULL)) OR ((scope_kind = 'service'::text) AND (service_id IS NOT NULL) AND (group_id IS NULL))))
);

--> statement-breakpoint

--
-- Name: node_network_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "node_network_config" (
	"node_id" text NOT NULL,
	"public_address" text,
	"address_kind" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: preview_environments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "preview_environments" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"deployment_id" uuid NOT NULL,
	"subdomain" text NOT NULL,
	"full_domain" text NOT NULL,
	"ssl_enabled" boolean DEFAULT true NOT NULL,
	"ssl_certificate_path" text,
	"expires_at" timestamp,
	"is_active" boolean DEFAULT true NOT NULL,
	"webhook_triggered" boolean DEFAULT false NOT NULL,
	"environment_variables" jsonb,
	"metadata" jsonb,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: preview_status_checks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "preview_status_checks" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"preview_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"repository_full_name" text NOT NULL,
	"commit_sha" text NOT NULL,
	"state" text NOT NULL,
	"context" text DEFAULT 'deployer/preview'::text NOT NULL,
	"target_url" text,
	"external_check_id" text,
	"delivery_id" text NOT NULL,
	"last_delivery_id" text,
	"refusal_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "preview_status_checks_state_check" CHECK ((state = ANY (ARRAY['queued'::text, 'in_progress'::text, 'success'::text, 'failure'::text, 'error'::text])))
);

--> statement-breakpoint

--
-- Name: provider_traefik_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "provider_traefik_templates" (
	"id" text NOT NULL,
	"provider_type" text NOT NULL,
	"template_name" text NOT NULL,
	"template_content" text NOT NULL,
	"description" text,
	"variables" jsonb,
	"is_default" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: pull_request_previews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "pull_request_previews" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"repository_external_id" text,
	"repository_full_name" text NOT NULL,
	"repository_url" text NOT NULL,
	"pull_request_number" integer NOT NULL,
	"head_sha" text NOT NULL,
	"head_branch" text,
	"base_branch" text NOT NULL,
	"base_sha" text,
	"service_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"environment_name" text DEFAULT 'preview'::text NOT NULL,
	"status" text DEFAULT 'queued'::text NOT NULL,
	"status_detail" text,
	"preview_name" text NOT NULL,
	"preview_domain" text,
	"preview_url" text,
	"deployment_id" uuid,
	"legacy_preview_id" uuid,
	"ttl_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"delivery_id" text NOT NULL,
	"last_delivery_id" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pull_request_previews_pull_request_number_check" CHECK ((pull_request_number > 0)),
	CONSTRAINT "pull_request_previews_status_check" CHECK ((status = ANY (ARRAY['queued'::text, 'provisioning'::text, 'ready'::text, 'failed'::text, 'destroying'::text, 'destroyed'::text, 'skipped'::text])))
);

--> statement-breakpoint

--
-- Name: region_failover_decisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "region_failover_decisions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"environment_id" uuid,
	"project_id" uuid,
	"from_region" text NOT NULL,
	"to_region" text,
	"status" text NOT NULL,
	"code" text,
	"reason" text,
	"policy" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "region_failover_decisions_status_check" CHECK ((status = ANY (ARRAY['planned'::text, 'refused'::text, 'executed'::text, 'failed'::text])))
);

--> statement-breakpoint

--
-- Name: registries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "registries" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"host" text NOT NULL,
	"username" text NOT NULL,
	"password" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: resource_ownership_index; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "resource_ownership_index" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"resource_kind" text NOT NULL,
	"resource_key" text NOT NULL,
	"owner_node_id" text NOT NULL,
	"owner_server_url" text,
	"priority" integer DEFAULT 0 NOT NULL,
	"status" resource_ownership_status DEFAULT 'active'::resource_ownership_status NOT NULL,
	"lease_holder_node_id" text,
	"lease_expires_at" timestamp,
	"version" integer DEFAULT 1 NOT NULL,
	"metadata" jsonb,
	"observed_at" timestamp NOT NULL,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: service_traefik_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_traefik_templates" (
	"id" text NOT NULL,
	"service_id" uuid NOT NULL,
	"template_content" text NOT NULL,
	"variables" jsonb,
	"is_active" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: status_check_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "status_check_configs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: status_check_samples; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "status_check_samples" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"outcome" text NOT NULL,
	"latency_ms" integer NOT NULL,
	"status_code" integer,
	"error" text,
	"cert_issuer" text,
	"cert_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: traefik_backups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_backups" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"backup_name" text NOT NULL,
	"backup_type" text NOT NULL,
	"original_path" text NOT NULL,
	"backup_content" text NOT NULL,
	"compression_type" text,
	"backup_size" integer,
	"metadata" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp
);

--> statement-breakpoint

--
-- Name: traefik_config_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_config_files" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"config_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"file_path" text NOT NULL,
	"relative_path" text NOT NULL,
	"file_type" text DEFAULT 'config'::text,
	"content_type" text,
	"size" integer,
	"checksum" text,
	"content" text,
	"last_synced" timestamp,
	"sync_status" text DEFAULT 'pending'::text,
	"sync_error" text,
	"is_active" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);

--> statement-breakpoint

--
-- Name: traefik_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_configs" (
	"id" text NOT NULL,
	"config_name" text NOT NULL,
	"config_content" text NOT NULL,
	"config_type" text NOT NULL,
	"storage_type" text DEFAULT 'project'::text NOT NULL,
	"project_id" uuid,
	"requires_file" boolean DEFAULT true,
	"sync_status" text DEFAULT 'pending'::text,
	"last_synced_at" timestamp,
	"sync_error_message" text,
	"file_checksum" text,
	"config_version" integer DEFAULT 1,
	"metadata" jsonb,
	"description" text,
	"tags" jsonb,
	"is_active" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: traefik_domain_routes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_domain_routes" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"config_id" uuid NOT NULL,
	"host_rule" text NOT NULL,
	"path_rule" text,
	"method" text,
	"headers" json,
	"priority" integer DEFAULT 1,
	"entry_point" text DEFAULT 'web'::text,
	"middleware" json,
	"is_active" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);

--> statement-breakpoint

--
-- Name: traefik_middleware; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_middleware" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"middleware_name" text NOT NULL,
	"middleware_type" text NOT NULL,
	"configuration" jsonb NOT NULL,
	"is_global" boolean DEFAULT false,
	"priority" integer DEFAULT 0,
	"is_active" boolean DEFAULT true,
	"file_path" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: traefik_middlewares; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_middlewares" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"config" json NOT NULL,
	"description" text,
	"is_global" boolean DEFAULT false,
	"service_id" uuid,
	"is_active" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);

--> statement-breakpoint

--
-- Name: traefik_plugins; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_plugins" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"plugin_name" text NOT NULL,
	"plugin_version" text NOT NULL,
	"plugin_source" text NOT NULL,
	"configuration" jsonb,
	"is_enabled" boolean DEFAULT true,
	"file_path" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: traefik_service_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_service_configs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"domain" text NOT NULL,
	"subdomain" text,
	"full_domain" text NOT NULL,
	"ssl_enabled" boolean DEFAULT false,
	"ssl_provider" text,
	"path_prefix" text,
	"port" integer NOT NULL,
	"middleware" json,
	"health_check" json,
	"is_active" boolean DEFAULT true,
	"config_content" text,
	"last_synced_at" timestamp,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);

--> statement-breakpoint

--
-- Name: traefik_service_targets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_service_targets" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"config_id" uuid NOT NULL,
	"url" text NOT NULL,
	"weight" integer DEFAULT 1,
	"health_check" json,
	"is_active" boolean DEFAULT true,
	"last_health_check" timestamp,
	"health_status" text DEFAULT 'unknown'::text,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);

--> statement-breakpoint

--
-- Name: traefik_ssl_certificates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_ssl_certificates" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"config_id" uuid NOT NULL,
	"domain" text NOT NULL,
	"subject_alt_names" json,
	"issuer" text,
	"serial_number" text,
	"fingerprint" text,
	"not_before" timestamp,
	"not_after" timestamp,
	"certificate_data" text,
	"private_key_data" text,
	"auto_renew" boolean DEFAULT true,
	"renewal_threshold" integer DEFAULT 30,
	"last_renewal" timestamp,
	"is_active" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);

--> statement-breakpoint

--
-- Name: traefik_static_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_static_configs" (
	"id" text NOT NULL,
	"project_id" uuid NOT NULL,
	"global_config" jsonb,
	"api_config" jsonb,
	"entry_points_config" jsonb,
	"providers_config" jsonb,
	"log_config" jsonb,
	"access_log_config" jsonb,
	"metrics_config" jsonb,
	"tracing_config" jsonb,
	"tls_config" jsonb,
	"certificate_resolvers_config" jsonb,
	"experimental_config" jsonb,
	"servers_transport_config" jsonb,
	"host_resolver_config" jsonb,
	"cluster_config" jsonb,
	"full_config" jsonb,
	"config_version" integer DEFAULT 1,
	"sync_status" text DEFAULT 'pending'::text,
	"last_synced_at" timestamp,
	"sync_error_message" text,
	"is_valid" boolean DEFAULT true,
	"validation_errors" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: traefik_static_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traefik_static_files" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"file_name" text NOT NULL,
	"file_content" text NOT NULL,
	"mime_type" text DEFAULT 'text/plain'::text,
	"file_size" integer,
	"relative_path" text NOT NULL,
	"is_public" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: traffic_policy_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "traffic_policy_reports" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"env_kind" text NOT NULL,
	"scope_kind" text NOT NULL,
	"group_id" uuid,
	"service_id" uuid,
	"runtime_kind" text NOT NULL,
	"stance" text NOT NULL,
	"mutual_tls" boolean DEFAULT false NOT NULL,
	"ingress_enforced" boolean DEFAULT false NOT NULL,
	"workload_identity" text NOT NULL,
	"enforcement_state" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "traffic_policy_reports_enforcement_state_check" CHECK ((enforcement_state = ANY (ARRAY['enforced'::text, 'partial'::text, 'unsupported'::text]))),
	CONSTRAINT "traffic_policy_reports_runtime_kind_check" CHECK ((runtime_kind = ANY (ARRAY['docker'::text, 'swarm'::text, 'kubernetes'::text, 'nomad'::text, 'compose'::text]))),
	CONSTRAINT "traffic_policy_reports_scope_kind_check" CHECK ((scope_kind = ANY (ARRAY['group'::text, 'service'::text]))),
	CONSTRAINT "traffic_policy_reports_scope_target_check" CHECK ((((scope_kind = 'group'::text) AND (group_id IS NOT NULL) AND (service_id IS NULL)) OR ((scope_kind = 'service'::text) AND (service_id IS NOT NULL)))),
	CONSTRAINT "traffic_policy_reports_stance_check" CHECK ((stance = ANY (ARRAY['allow-inside'::text, 'deny-all'::text]))),
	CONSTRAINT "traffic_policy_reports_workload_identity_check" CHECK ((workload_identity = ANY (ARRAY['none'::text, 'edge-mtls'::text, 'workload-mtls'::text, 'unsupported'::text])))
);

--> statement-breakpoint

--
-- Name: bitbucket_apps bitbucket_apps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "bitbucket_apps"
    ADD CONSTRAINT "bitbucket_apps_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: bitbucket_webhook_events bitbucket_webhook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "bitbucket_webhook_events"
    ADD CONSTRAINT "bitbucket_webhook_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cloud_accounts cloud_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cloud_accounts"
    ADD CONSTRAINT "cloud_accounts_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cloud_servers cloud_servers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cloud_servers"
    ADD CONSTRAINT "cloud_servers_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cluster_admission_requests cluster_admission_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cluster_admission_requests"
    ADD CONSTRAINT "cluster_admission_requests_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cluster_join_grants cluster_join_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cluster_join_grants"
    ADD CONSTRAINT "cluster_join_grants_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cluster_migration_state cluster_migration_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cluster_migration_state"
    ADD CONSTRAINT "cluster_migration_state_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cluster_node_metrics cluster_node_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cluster_node_metrics"
    ADD CONSTRAINT "cluster_node_metrics_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cluster_nodes cluster_nodes_node_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cluster_nodes"
    ADD CONSTRAINT "cluster_nodes_node_id_unique" UNIQUE (node_id);

--> statement-breakpoint

--
-- Name: cluster_nodes cluster_nodes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cluster_nodes"
    ADD CONSTRAINT "cluster_nodes_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cluster_server_allocations cluster_server_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cluster_server_allocations"
    ADD CONSTRAINT "cluster_server_allocations_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cluster_signing_keys cluster_signing_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cluster_signing_keys"
    ADD CONSTRAINT "cluster_signing_keys_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: dns_providers dns_providers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "dns_providers"
    ADD CONSTRAINT "dns_providers_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: git_provider_connections git_provider_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "git_provider_connections"
    ADD CONSTRAINT "git_provider_connections_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: gitea_apps gitea_apps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "gitea_apps"
    ADD CONSTRAINT "gitea_apps_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: gitea_webhook_events gitea_webhook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "gitea_webhook_events"
    ADD CONSTRAINT "gitea_webhook_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: github_apps github_apps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "github_apps"
    ADD CONSTRAINT "github_apps_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: github_deployment_rules github_deployment_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "github_deployment_rules"
    ADD CONSTRAINT "github_deployment_rules_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: github_installations github_installations_installation_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "github_installations"
    ADD CONSTRAINT "github_installations_installation_id_unique" UNIQUE (installation_id);

--> statement-breakpoint

--
-- Name: github_installations github_installations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "github_installations"
    ADD CONSTRAINT "github_installations_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: github_preview_deployments github_preview_deployments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "github_preview_deployments"
    ADD CONSTRAINT "github_preview_deployments_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: github_repositories github_repositories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "github_repositories"
    ADD CONSTRAINT "github_repositories_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: github_repositories github_repositories_repository_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "github_repositories"
    ADD CONSTRAINT "github_repositories_repository_id_unique" UNIQUE (repository_id);

--> statement-breakpoint

--
-- Name: github_repository_configs github_repository_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "github_repository_configs"
    ADD CONSTRAINT "github_repository_configs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: github_webhook_events github_webhook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "github_webhook_events"
    ADD CONSTRAINT "github_webhook_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: gitlab_apps gitlab_apps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "gitlab_apps"
    ADD CONSTRAINT "gitlab_apps_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: gitlab_webhook_events gitlab_webhook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "gitlab_webhook_events"
    ADD CONSTRAINT "gitlab_webhook_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: ingress_config_snapshots ingress_config_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ingress_config_snapshots"
    ADD CONSTRAINT "ingress_config_snapshots_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: ingress_lane_publications ingress_lane_publications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ingress_lane_publications"
    ADD CONSTRAINT "ingress_lane_publications_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: ingress_routes ingress_routes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ingress_routes"
    ADD CONSTRAINT "ingress_routes_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: middleware_chain_entries middleware_chain_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "middleware_chain_entries"
    ADD CONSTRAINT "middleware_chain_entries_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: middleware_chains middleware_chains_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "middleware_chains"
    ADD CONSTRAINT "middleware_chains_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: middleware_definitions middleware_definitions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "middleware_definitions"
    ADD CONSTRAINT "middleware_definitions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: middleware_values middleware_values_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "middleware_values"
    ADD CONSTRAINT "middleware_values_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: node_network_config node_network_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "node_network_config"
    ADD CONSTRAINT "node_network_config_pkey" PRIMARY KEY (node_id);

--> statement-breakpoint

--
-- Name: preview_environments preview_environments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "preview_environments"
    ADD CONSTRAINT "preview_environments_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: preview_environments preview_environments_subdomain_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "preview_environments"
    ADD CONSTRAINT "preview_environments_subdomain_unique" UNIQUE (subdomain);

--> statement-breakpoint

--
-- Name: preview_status_checks preview_status_checks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "preview_status_checks"
    ADD CONSTRAINT "preview_status_checks_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: provider_traefik_templates provider_traefik_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "provider_traefik_templates"
    ADD CONSTRAINT "provider_traefik_templates_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: provider_traefik_templates provider_traefik_templates_provider_type_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "provider_traefik_templates"
    ADD CONSTRAINT "provider_traefik_templates_provider_type_unique" UNIQUE (provider_type);

--> statement-breakpoint

--
-- Name: pull_request_previews pull_request_previews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "pull_request_previews"
    ADD CONSTRAINT "pull_request_previews_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: region_failover_decisions region_failover_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "region_failover_decisions"
    ADD CONSTRAINT "region_failover_decisions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: registries registries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "registries"
    ADD CONSTRAINT "registries_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: resource_ownership_index resource_ownership_index_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "resource_ownership_index"
    ADD CONSTRAINT "resource_ownership_index_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_traefik_templates service_traefik_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_traefik_templates"
    ADD CONSTRAINT "service_traefik_templates_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_backups traefik_backups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_backups"
    ADD CONSTRAINT "traefik_backups_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_config_files traefik_config_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_config_files"
    ADD CONSTRAINT "traefik_config_files_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_configs traefik_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_configs"
    ADD CONSTRAINT "traefik_configs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_domain_routes traefik_domain_routes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_domain_routes"
    ADD CONSTRAINT "traefik_domain_routes_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_middleware traefik_middleware_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_middleware"
    ADD CONSTRAINT "traefik_middleware_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_middlewares traefik_middlewares_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_middlewares"
    ADD CONSTRAINT "traefik_middlewares_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_plugins traefik_plugins_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_plugins"
    ADD CONSTRAINT "traefik_plugins_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_service_configs traefik_service_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_service_configs"
    ADD CONSTRAINT "traefik_service_configs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_service_targets traefik_service_targets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_service_targets"
    ADD CONSTRAINT "traefik_service_targets_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_ssl_certificates traefik_ssl_certificates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_ssl_certificates"
    ADD CONSTRAINT "traefik_ssl_certificates_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_static_configs traefik_static_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_static_configs"
    ADD CONSTRAINT "traefik_static_configs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traefik_static_configs traefik_static_configs_project_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_static_configs"
    ADD CONSTRAINT "traefik_static_configs_project_id_unique" UNIQUE (project_id);

--> statement-breakpoint

--
-- Name: traefik_static_files traefik_static_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traefik_static_files"
    ADD CONSTRAINT "traefik_static_files_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: traffic_policy_reports traffic_policy_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "traffic_policy_reports"
    ADD CONSTRAINT "traffic_policy_reports_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: bitbucket_apps_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "bitbucket_apps_created_at_idx" ON bitbucket_apps USING btree (created_at);

--> statement-breakpoint

--
-- Name: bitbucket_apps_workspace_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "bitbucket_apps_workspace_idx" ON bitbucket_apps USING btree (workspace);

--> statement-breakpoint

--
-- Name: bitbucket_webhook_events_app_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "bitbucket_webhook_events_app_id_idx" ON bitbucket_webhook_events USING btree (bitbucket_app_id);

--> statement-breakpoint

--
-- Name: bitbucket_webhook_events_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "bitbucket_webhook_events_created_at_idx" ON bitbucket_webhook_events USING btree (created_at);

--> statement-breakpoint

--
-- Name: bitbucket_webhook_events_delivery_id_uniq_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "bitbucket_webhook_events_delivery_id_uniq_idx" ON bitbucket_webhook_events USING btree (delivery_id);

--> statement-breakpoint

--
-- Name: cloud_accounts_provider_label_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "cloud_accounts_provider_label_unique" ON cloud_accounts USING btree (provider, label);

--> statement-breakpoint

--
-- Name: cloud_servers_account_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cloud_servers_account_idx" ON cloud_servers USING btree (account_id);

--> statement-breakpoint

--
-- Name: cloud_servers_provider_server_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "cloud_servers_provider_server_unique" ON cloud_servers USING btree (provider, provider_server_id);

--> statement-breakpoint

--
-- Name: cloud_servers_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cloud_servers_status_idx" ON cloud_servers USING btree (status);

--> statement-breakpoint

--
-- Name: cluster_admission_requests_cluster_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cluster_admission_requests_cluster_idx" ON cluster_admission_requests USING btree (updated_at);

--> statement-breakpoint

--
-- Name: cluster_admission_requests_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cluster_admission_requests_status_idx" ON cluster_admission_requests USING btree (status, updated_at);

--> statement-breakpoint

--
-- Name: cluster_join_grants_cluster_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cluster_join_grants_cluster_status_idx" ON cluster_join_grants USING btree (status);

--> statement-breakpoint

--
-- Name: cluster_join_grants_expires_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cluster_join_grants_expires_at_idx" ON cluster_join_grants USING btree (expires_at);

--> statement-breakpoint

--
-- Name: cluster_join_grants_token_hash_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "cluster_join_grants_token_hash_uidx" ON cluster_join_grants USING btree (grant_token_hash);

--> statement-breakpoint

--
-- Name: cluster_node_metrics_cluster_node_reported_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cluster_node_metrics_cluster_node_reported_idx" ON cluster_node_metrics USING btree (node_id, reported_at);

--> statement-breakpoint

--
-- Name: cluster_nodes_cluster_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cluster_nodes_cluster_status_idx" ON cluster_nodes USING btree (status);

--> statement-breakpoint

--
-- Name: cluster_server_allocations_server_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cluster_server_allocations_server_idx" ON cluster_server_allocations USING btree (server_node_id, updated_at);

--> statement-breakpoint

--
-- Name: cluster_server_allocations_unique_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "cluster_server_allocations_unique_uidx" ON cluster_server_allocations USING btree (server_node_id);

--> statement-breakpoint

--
-- Name: cluster_signing_keys_cluster_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cluster_signing_keys_cluster_status_idx" ON cluster_signing_keys USING btree (status);

--> statement-breakpoint

--
-- Name: cluster_signing_keys_kid_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "cluster_signing_keys_kid_uidx" ON cluster_signing_keys USING btree (kid);

--> statement-breakpoint

--
-- Name: dns_providers_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "dns_providers_type_idx" ON dns_providers USING btree (provider_type);

--> statement-breakpoint

--
-- Name: git_provider_connections_account_login_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "git_provider_connections_account_login_idx" ON git_provider_connections USING btree (account_login);

--> statement-breakpoint

--
-- Name: git_provider_connections_provider_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "git_provider_connections_provider_idx" ON git_provider_connections USING btree (provider);

--> statement-breakpoint

--
-- Name: git_provider_connections_provider_name_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "git_provider_connections_provider_name_uidx" ON git_provider_connections USING btree (provider, name);

--> statement-breakpoint

--
-- Name: git_provider_connections_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "git_provider_connections_status_idx" ON git_provider_connections USING btree (status);

--> statement-breakpoint

--
-- Name: gitea_apps_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "gitea_apps_created_at_idx" ON gitea_apps USING btree (created_at);

--> statement-breakpoint

--
-- Name: gitea_webhook_events_app_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "gitea_webhook_events_app_id_idx" ON gitea_webhook_events USING btree (gitea_app_id);

--> statement-breakpoint

--
-- Name: gitea_webhook_events_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "gitea_webhook_events_created_at_idx" ON gitea_webhook_events USING btree (created_at);

--> statement-breakpoint

--
-- Name: gitea_webhook_events_delivery_id_uniq_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "gitea_webhook_events_delivery_id_uniq_idx" ON gitea_webhook_events USING btree (delivery_id);

--> statement-breakpoint

--
-- Name: github_apps_app_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_apps_app_id_idx" ON github_apps USING btree (app_id);

--> statement-breakpoint

--
-- Name: github_deployment_rules_priority_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_deployment_rules_priority_idx" ON github_deployment_rules USING btree (priority);

--> statement-breakpoint

--
-- Name: github_deployment_rules_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_deployment_rules_project_id_idx" ON github_deployment_rules USING btree (project_id);

--> statement-breakpoint

--
-- Name: github_preview_deployments_pr_number_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_preview_deployments_pr_number_idx" ON github_preview_deployments USING btree (pr_number);

--> statement-breakpoint

--
-- Name: github_preview_deployments_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_preview_deployments_project_id_idx" ON github_preview_deployments USING btree (project_id);

--> statement-breakpoint

--
-- Name: github_preview_deployments_repo_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_preview_deployments_repo_id_idx" ON github_preview_deployments USING btree (repository_id);

--> statement-breakpoint

--
-- Name: github_preview_deployments_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_preview_deployments_status_idx" ON github_preview_deployments USING btree (status);

--> statement-breakpoint

--
-- Name: github_repo_configs_github_app_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_repo_configs_github_app_id_idx" ON github_repository_configs USING btree (github_app_id);

--> statement-breakpoint

--
-- Name: github_repo_configs_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_repo_configs_project_id_idx" ON github_repository_configs USING btree (project_id);

--> statement-breakpoint

--
-- Name: github_repo_configs_repo_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_repo_configs_repo_id_idx" ON github_repository_configs USING btree (repository_id);

--> statement-breakpoint

--
-- Name: github_webhook_events_app_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_webhook_events_app_id_idx" ON github_webhook_events USING btree (github_app_id);

--> statement-breakpoint

--
-- Name: github_webhook_events_delivery_id_uniq_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "github_webhook_events_delivery_id_uniq_idx" ON github_webhook_events USING btree (delivery_id);

--> statement-breakpoint

--
-- Name: github_webhook_events_processed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "github_webhook_events_processed_idx" ON github_webhook_events USING btree (processed);

--> statement-breakpoint

--
-- Name: gitlab_apps_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "gitlab_apps_created_at_idx" ON gitlab_apps USING btree (created_at);

--> statement-breakpoint

--
-- Name: gitlab_webhook_events_app_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "gitlab_webhook_events_app_id_idx" ON gitlab_webhook_events USING btree (gitlab_app_id);

--> statement-breakpoint

--
-- Name: gitlab_webhook_events_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "gitlab_webhook_events_created_at_idx" ON gitlab_webhook_events USING btree (created_at);

--> statement-breakpoint

--
-- Name: gitlab_webhook_events_delivery_id_uniq_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "gitlab_webhook_events_delivery_id_uniq_idx" ON gitlab_webhook_events USING btree (delivery_id);

--> statement-breakpoint

--
-- Name: ingress_config_snapshots_active_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ingress_config_snapshots_active_uq" ON ingress_config_snapshots USING btree (env_kind) WHERE active;

--> statement-breakpoint

--
-- Name: ingress_config_snapshots_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ingress_config_snapshots_created_idx" ON ingress_config_snapshots USING btree (created_at DESC);

--> statement-breakpoint

--
-- Name: ingress_config_snapshots_hash_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ingress_config_snapshots_hash_uq" ON ingress_config_snapshots USING btree (hash);

--> statement-breakpoint

--
-- Name: ingress_lane_publications_active_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ingress_lane_publications_active_uq" ON ingress_lane_publications USING btree (env_kind, lane) WHERE active;

--> statement-breakpoint

--
-- Name: ingress_lane_publications_env_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ingress_lane_publications_env_active_idx" ON ingress_lane_publications USING btree (env_kind, active);

--> statement-breakpoint

--
-- Name: ingress_routes_enabled_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ingress_routes_enabled_name_uq" ON ingress_routes USING btree (name) WHERE enabled;

--> statement-breakpoint

--
-- Name: ingress_routes_generated_identity_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ingress_routes_generated_identity_uq" ON ingress_routes USING btree (source, source_ref) WHERE ((source <> 'platform'::text) AND (source_ref IS NOT NULL));

--> statement-breakpoint

--
-- Name: ingress_routes_platform_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ingress_routes_platform_name_uq" ON ingress_routes USING btree (name) WHERE (source = 'platform'::text);

--> statement-breakpoint

--
-- Name: ingress_routes_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ingress_routes_service_idx" ON ingress_routes USING btree (service_id);

--> statement-breakpoint

--
-- Name: ingress_routes_source_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ingress_routes_source_idx" ON ingress_routes USING btree (source, source_ref);

--> statement-breakpoint

--
-- Name: middleware_chain_entries_definition_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "middleware_chain_entries_definition_idx" ON middleware_chain_entries USING btree (definition_id);

--> statement-breakpoint

--
-- Name: middleware_chain_entries_definition_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "middleware_chain_entries_definition_uq" ON middleware_chain_entries USING btree (chain_id, definition_id);

--> statement-breakpoint

--
-- Name: middleware_chain_entries_position_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "middleware_chain_entries_position_uq" ON middleware_chain_entries USING btree (chain_id, "position");

--> statement-breakpoint

--
-- Name: middleware_chains_global_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "middleware_chains_global_name_uq" ON middleware_chains USING btree (name) WHERE (scope_kind = 'global'::text);

--> statement-breakpoint

--
-- Name: middleware_chains_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "middleware_chains_group_idx" ON middleware_chains USING btree (group_id);

--> statement-breakpoint

--
-- Name: middleware_chains_scoped_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "middleware_chains_scoped_name_uq" ON middleware_chains USING btree (scope_kind, COALESCE(group_id, service_id), name) WHERE (scope_kind <> 'global'::text);

--> statement-breakpoint

--
-- Name: middleware_chains_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "middleware_chains_service_idx" ON middleware_chains USING btree (service_id);

--> statement-breakpoint

--
-- Name: middleware_definitions_global_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "middleware_definitions_global_name_uq" ON middleware_definitions USING btree (name) WHERE (scope_kind = 'global'::text);

--> statement-breakpoint

--
-- Name: middleware_definitions_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "middleware_definitions_group_idx" ON middleware_definitions USING btree (group_id);

--> statement-breakpoint

--
-- Name: middleware_definitions_kind_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "middleware_definitions_kind_idx" ON middleware_definitions USING btree (kind);

--> statement-breakpoint

--
-- Name: middleware_definitions_scoped_name_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "middleware_definitions_scoped_name_uq" ON middleware_definitions USING btree (scope_kind, COALESCE(group_id, service_id), name) WHERE (scope_kind <> 'global'::text);

--> statement-breakpoint

--
-- Name: middleware_definitions_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "middleware_definitions_service_idx" ON middleware_definitions USING btree (service_id);

--> statement-breakpoint

--
-- Name: middleware_values_definition_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "middleware_values_definition_idx" ON middleware_values USING btree (definition_id);

--> statement-breakpoint

--
-- Name: middleware_values_global_env_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "middleware_values_global_env_uq" ON middleware_values USING btree (definition_id, COALESCE(env_kind, '*'::text)) WHERE (scope_kind = 'global'::text);

--> statement-breakpoint

--
-- Name: middleware_values_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "middleware_values_group_idx" ON middleware_values USING btree (group_id);

--> statement-breakpoint

--
-- Name: middleware_values_scoped_env_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "middleware_values_scoped_env_uq" ON middleware_values USING btree (definition_id, scope_kind, COALESCE(group_id, service_id), COALESCE(env_kind, '*'::text)) WHERE (scope_kind <> 'global'::text);

--> statement-breakpoint

--
-- Name: middleware_values_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "middleware_values_service_idx" ON middleware_values USING btree (service_id);

--> statement-breakpoint

--
-- Name: preview_status_checks_external_check_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "preview_status_checks_external_check_id_idx" ON preview_status_checks USING btree (external_check_id);

--> statement-breakpoint

--
-- Name: preview_status_checks_preview_commit_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "preview_status_checks_preview_commit_uidx" ON preview_status_checks USING btree (preview_id, commit_sha);

--> statement-breakpoint

--
-- Name: preview_status_checks_state_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "preview_status_checks_state_idx" ON preview_status_checks USING btree (state);

--> statement-breakpoint

--
-- Name: pull_request_previews_connection_repo_pr_service_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "pull_request_previews_connection_repo_pr_service_uidx" ON pull_request_previews USING btree (connection_id, repository_full_name, pull_request_number, service_id);

--> statement-breakpoint

--
-- Name: pull_request_previews_deployment_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "pull_request_previews_deployment_id_idx" ON pull_request_previews USING btree (deployment_id);

--> statement-breakpoint

--
-- Name: pull_request_previews_service_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "pull_request_previews_service_status_idx" ON pull_request_previews USING btree (service_id, status);

--> statement-breakpoint

--
-- Name: pull_request_previews_ttl_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "pull_request_previews_ttl_at_idx" ON pull_request_previews USING btree (ttl_at);

--> statement-breakpoint

--
-- Name: region_failover_decisions_environment_decided_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "region_failover_decisions_environment_decided_idx" ON region_failover_decisions USING btree (environment_id, decided_at DESC);

--> statement-breakpoint

--
-- Name: registries_host_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "registries_host_unique" ON registries USING btree (host);

--> statement-breakpoint

--
-- Name: resource_ownership_index_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "resource_ownership_index_lookup_idx" ON resource_ownership_index USING btree (resource_kind, resource_key, status);

--> statement-breakpoint

--
-- Name: resource_ownership_index_owner_node_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "resource_ownership_index_owner_node_idx" ON resource_ownership_index USING btree (owner_node_id);

--> statement-breakpoint

--
-- Name: resource_ownership_index_unique_owner_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "resource_ownership_index_unique_owner_uidx" ON resource_ownership_index USING btree (resource_kind, resource_key, owner_node_id);

--> statement-breakpoint

--
-- Name: status_check_configs_service_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "status_check_configs_service_uniq" ON status_check_configs USING btree (service_id);

--> statement-breakpoint

--
-- Name: status_check_samples_observed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "status_check_samples_observed_idx" ON status_check_samples USING btree (observed_at);

--> statement-breakpoint

--
-- Name: status_check_samples_service_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "status_check_samples_service_time_idx" ON status_check_samples USING btree (service_id, observed_at);

--> statement-breakpoint

--
-- Name: traefik_config_files_config_file_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "traefik_config_files_config_file_unique" ON traefik_config_files USING btree (config_id, file_path);

--> statement-breakpoint

--
-- Name: traefik_config_files_config_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_config_files_config_id_idx" ON traefik_config_files USING btree (config_id);

--> statement-breakpoint

--
-- Name: traefik_config_files_file_path_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_config_files_file_path_idx" ON traefik_config_files USING btree (file_path);

--> statement-breakpoint

--
-- Name: traefik_config_files_file_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_config_files_file_type_idx" ON traefik_config_files USING btree (file_type);

--> statement-breakpoint

--
-- Name: traefik_config_files_sync_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_config_files_sync_status_idx" ON traefik_config_files USING btree (sync_status);

--> statement-breakpoint

--
-- Name: traefik_domain_routes_config_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_domain_routes_config_id_idx" ON traefik_domain_routes USING btree (config_id);

--> statement-breakpoint

--
-- Name: traefik_domain_routes_host_rule_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_domain_routes_host_rule_idx" ON traefik_domain_routes USING btree (host_rule);

--> statement-breakpoint

--
-- Name: traefik_domain_routes_priority_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_domain_routes_priority_idx" ON traefik_domain_routes USING btree (priority);

--> statement-breakpoint

--
-- Name: traefik_middlewares_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_middlewares_name_idx" ON traefik_middlewares USING btree (name);

--> statement-breakpoint

--
-- Name: traefik_middlewares_service_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_middlewares_service_id_idx" ON traefik_middlewares USING btree (service_id);

--> statement-breakpoint

--
-- Name: traefik_middlewares_service_name_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "traefik_middlewares_service_name_unique" ON traefik_middlewares USING btree (service_id, name);

--> statement-breakpoint

--
-- Name: traefik_middlewares_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_middlewares_type_idx" ON traefik_middlewares USING btree (type);

--> statement-breakpoint

--
-- Name: traefik_service_configs_domain_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_service_configs_domain_idx" ON traefik_service_configs USING btree (domain);

--> statement-breakpoint

--
-- Name: traefik_service_configs_full_domain_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_service_configs_full_domain_idx" ON traefik_service_configs USING btree (full_domain);

--> statement-breakpoint

--
-- Name: traefik_service_configs_service_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_service_configs_service_id_idx" ON traefik_service_configs USING btree (service_id);

--> statement-breakpoint

--
-- Name: traefik_service_configs_service_id_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "traefik_service_configs_service_id_unique" ON traefik_service_configs USING btree (service_id);

--> statement-breakpoint

--
-- Name: traefik_service_targets_config_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_service_targets_config_id_idx" ON traefik_service_targets USING btree (config_id);

--> statement-breakpoint

--
-- Name: traefik_service_targets_health_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_service_targets_health_status_idx" ON traefik_service_targets USING btree (health_status);

--> statement-breakpoint

--
-- Name: traefik_service_targets_url_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_service_targets_url_idx" ON traefik_service_targets USING btree (url);

--> statement-breakpoint

--
-- Name: traefik_ssl_certificates_config_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_ssl_certificates_config_id_idx" ON traefik_ssl_certificates USING btree (config_id);

--> statement-breakpoint

--
-- Name: traefik_ssl_certificates_domain_config_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "traefik_ssl_certificates_domain_config_unique" ON traefik_ssl_certificates USING btree (config_id, domain);

--> statement-breakpoint

--
-- Name: traefik_ssl_certificates_domain_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_ssl_certificates_domain_idx" ON traefik_ssl_certificates USING btree (domain);

--> statement-breakpoint

--
-- Name: traefik_ssl_certificates_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traefik_ssl_certificates_expiry_idx" ON traefik_ssl_certificates USING btree (not_after);

--> statement-breakpoint

--
-- Name: traffic_policy_reports_env_updated_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traffic_policy_reports_env_updated_idx" ON traffic_policy_reports USING btree (env_kind, updated_at);

--> statement-breakpoint

--
-- Name: traffic_policy_reports_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traffic_policy_reports_group_idx" ON traffic_policy_reports USING btree (group_id);

--> statement-breakpoint

--
-- Name: traffic_policy_reports_group_scope_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "traffic_policy_reports_group_scope_uidx" ON traffic_policy_reports USING btree (env_kind, scope_kind, group_id, runtime_kind) WHERE (scope_kind = 'group'::text);

--> statement-breakpoint

--
-- Name: traffic_policy_reports_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "traffic_policy_reports_service_idx" ON traffic_policy_reports USING btree (service_id);

--> statement-breakpoint

--
-- Name: traffic_policy_reports_service_scope_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "traffic_policy_reports_service_scope_uidx" ON traffic_policy_reports USING btree (env_kind, scope_kind, service_id, runtime_kind) WHERE (scope_kind = 'service'::text);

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
