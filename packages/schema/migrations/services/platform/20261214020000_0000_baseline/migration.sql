-- Baseline of the platform service's OWN database (database-per-service).
-- Generated from the real global schema, restricted to tables owned by platform.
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
-- Name: app_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "app_config" (
	"key" text NOT NULL,
	"value" text NOT NULL,
	"description" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text
);

--> statement-breakpoint

--
-- Name: app_instances; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "app_instances" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"kind" text DEFAULT 'external'::text NOT NULL,
	"token_hash" text NOT NULL,
	"status" text DEFAULT 'active'::text NOT NULL,
	"created_by_user_id" text,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: audit_legal_holds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "audit_legal_holds" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"actor_user_id" text,
	"resource_type" text,
	"resource_id" text,
	"project_id" text,
	"window_from" timestamp with time zone,
	"window_to" timestamp with time zone,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"released_by" text,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_legal_holds_reason_check" CHECK ((length(btrim(reason)) > 0)),
	CONSTRAINT "audit_legal_holds_release_check" CHECK (((released_at IS NULL) OR (released_by IS NOT NULL))),
	CONSTRAINT "audit_legal_holds_scope_check" CHECK ((scope = ANY (ARRAY['platform_audit'::text, 'auth_audit'::text]))),
	CONSTRAINT "audit_legal_holds_subject_check" CHECK (((actor_user_id IS NOT NULL) OR (resource_id IS NOT NULL) OR (project_id IS NOT NULL))),
	CONSTRAINT "audit_legal_holds_window_check" CHECK (((window_from IS NULL) OR (window_to IS NULL) OR (window_to >= window_from)))
);

--> statement-breakpoint

--
-- Name: compliance_evidence_bundles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "compliance_evidence_bundles" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text,
	"generated_by" text NOT NULL,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"period_from" timestamp with time zone NOT NULL,
	"period_to" timestamp with time zone NOT NULL,
	"schema_version" text NOT NULL,
	"control_map_version" text NOT NULL,
	"payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"signature" text NOT NULL,
	"signature_algorithm" text NOT NULL,
	"signing_key_id" text,
	"summary" jsonb NOT NULL,
	"caveats" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compliance_evidence_bundles_key_id_check" CHECK ((((signature_algorithm = 'sha256-unkeyed'::text) AND (signing_key_id IS NULL)) OR ((signature_algorithm = 'hmac-sha256'::text) AND (signing_key_id IS NOT NULL)))),
	CONSTRAINT "compliance_evidence_bundles_period_check" CHECK ((period_to >= period_from)),
	CONSTRAINT "compliance_evidence_bundles_signature_algorithm_check" CHECK ((signature_algorithm = ANY (ARRAY['hmac-sha256'::text, 'sha256-unkeyed'::text])))
);

--> statement-breakpoint

--
-- Name: control_plane_leases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "control_plane_leases" (
	"lease" text NOT NULL,
	"holder_id" text NOT NULL,
	"epoch" bigint DEFAULT 0 NOT NULL,
	"acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"renewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "control_plane_leases_epoch_check" CHECK ((epoch >= 0))
);

--> statement-breakpoint

--
-- Name: core_event_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "core_event_logs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"namespace" text NOT NULL,
	"event_name" text NOT NULL,
	"event_key" text NOT NULL,
	"sequence" integer NOT NULL,
	"input" jsonb NOT NULL,
	"output" jsonb NOT NULL,
	"emitted_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: core_event_streams; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "core_event_streams" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"namespace" text NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"scope" text DEFAULT 'global'::text NOT NULL,
	"scope_id" text,
	"filters" jsonb,
	"replay_default" boolean DEFAULT true NOT NULL,
	"replay_limit_default" integer DEFAULT 100 NOT NULL,
	"created_by" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: dsar_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "dsar_requests" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text,
	"subject_user_id" text,
	"subject_email" text NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"requested_by" text NOT NULL,
	"reason" text,
	"refusal_code" text,
	"refusal_reason" text,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"artifact" jsonb,
	"artifact_hash" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dsar_requests_kind_check" CHECK ((kind = ANY (ARRAY['export'::text, 'erasure'::text]))),
	CONSTRAINT "dsar_requests_refusal_code_check" CHECK (((refusal_code IS NULL) OR (refusal_code = ANY (ARRAY['legal-hold'::text, 'sole-organization-owner'::text, 'self-request'::text, 'open-access-review'::text])))),
	CONSTRAINT "dsar_requests_refusal_payload_check" CHECK (((status <> 'refused'::text) OR ((refusal_code IS NOT NULL) AND (refusal_reason IS NOT NULL)))),
	CONSTRAINT "dsar_requests_status_check" CHECK ((status = ANY (ARRAY['completed'::text, 'refused'::text, 'failed'::text])))
);

--> statement-breakpoint

--
-- Name: platform_audit_checkpoints; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "platform_audit_checkpoints" (
	"id" bigint NOT NULL,
	"cutoff" timestamp with time zone NOT NULL,
	"last_pruned_id" bigint NOT NULL,
	"last_pruned_hash" text NOT NULL,
	"pruned_count" bigint NOT NULL,
	"checkpoint_hash" text NOT NULL,
	"previous_checkpoint_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: platform_audit_checkpoints_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "platform_audit_checkpoints_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: platform_audit_checkpoints_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "platform_audit_checkpoints_id_seq" OWNED BY "platform_audit_checkpoints"."id";

--> statement-breakpoint

--
-- Name: platform_audit_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "platform_audit_events" (
	"id" bigint NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_user_id" text,
	"actor_label" text NOT NULL,
	"action" text NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" text,
	"project_id" text,
	"service_id" text,
	"summary" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" text,
	"user_agent" text,
	"prev_hash" text,
	"hash" text NOT NULL
);

--> statement-breakpoint

--
-- Name: platform_audit_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "platform_audit_events_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: platform_audit_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "platform_audit_events_id_seq" OWNED BY "platform_audit_events"."id";

--> statement-breakpoint

--
-- Name: platform_plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "platform_plans" (
	"id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"seats" integer NOT NULL,
	"projects" integer NOT NULL,
	"services" integer NOT NULL,
	"concurrency" integer NOT NULL,
	"deploys_per_month" integer NOT NULL,
	"storage_bytes" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: retention_enforcement_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "retention_enforcement_runs" (
	"id" bigint NOT NULL,
	"scope" text NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"cutoff" timestamp with time zone,
	"eligible" bigint,
	"deleted" bigint,
	"blocked_by_hold" bigint,
	"checkpoint_id" bigint,
	"error" text,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "retention_enforcement_runs_scope_check" CHECK ((scope = ANY (ARRAY['platform_audit'::text, 'auth_audit'::text, 'runtime_logs'::text]))),
	CONSTRAINT "retention_enforcement_runs_status_check" CHECK ((status = ANY (ARRAY['succeeded'::text, 'failed'::text, 'partial'::text]))),
	CONSTRAINT "retention_enforcement_runs_trigger_check" CHECK ((trigger = ANY (ARRAY['scheduled'::text, 'manual'::text])))
);

--> statement-breakpoint

--
-- Name: retention_enforcement_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "retention_enforcement_runs_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: retention_enforcement_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "retention_enforcement_runs_id_seq" OWNED BY "retention_enforcement_runs"."id";

--> statement-breakpoint

--
-- Name: retention_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "retention_policies" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"retention_days" integer NOT NULL,
	"max_rows" integer,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retention_policies_max_rows_check" CHECK (((max_rows IS NULL) OR (max_rows > 0))),
	CONSTRAINT "retention_policies_retention_days_check" CHECK ((retention_days > 0)),
	CONSTRAINT "retention_policies_scope_check" CHECK ((scope = ANY (ARRAY['platform_audit'::text, 'auth_audit'::text, 'runtime_logs'::text])))
);

--> statement-breakpoint

--
-- Name: schema_version; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "schema_version" (
	"node_id" text NOT NULL,
	"schema_version" text NOT NULL,
	"applied_migrations" jsonb NOT NULL,
	"app_version" text NOT NULL,
	"last_verification" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: seed_version; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "seed_version" (
	"version" text NOT NULL,
	"applied_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: platform_audit_checkpoints id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "platform_audit_checkpoints" ALTER COLUMN "id" SET DEFAULT nextval('public.platform_audit_checkpoints_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: platform_audit_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "platform_audit_events" ALTER COLUMN "id" SET DEFAULT nextval('public.platform_audit_events_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: retention_enforcement_runs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "retention_enforcement_runs" ALTER COLUMN "id" SET DEFAULT nextval('public.retention_enforcement_runs_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: app_config app_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "app_config"
    ADD CONSTRAINT "app_config_pkey" PRIMARY KEY (key);

--> statement-breakpoint

--
-- Name: app_instances app_instances_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "app_instances"
    ADD CONSTRAINT "app_instances_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: app_instances app_instances_token_hash_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "app_instances"
    ADD CONSTRAINT "app_instances_token_hash_unique" UNIQUE (token_hash);

--> statement-breakpoint

--
-- Name: audit_legal_holds audit_legal_holds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "audit_legal_holds"
    ADD CONSTRAINT "audit_legal_holds_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: compliance_evidence_bundles compliance_evidence_bundles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "compliance_evidence_bundles"
    ADD CONSTRAINT "compliance_evidence_bundles_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: control_plane_leases control_plane_leases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "control_plane_leases"
    ADD CONSTRAINT "control_plane_leases_pkey" PRIMARY KEY (lease);

--> statement-breakpoint

--
-- Name: core_event_logs core_event_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "core_event_logs"
    ADD CONSTRAINT "core_event_logs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: core_event_streams core_event_streams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "core_event_streams"
    ADD CONSTRAINT "core_event_streams_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: dsar_requests dsar_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "dsar_requests"
    ADD CONSTRAINT "dsar_requests_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: platform_audit_checkpoints platform_audit_checkpoints_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "platform_audit_checkpoints"
    ADD CONSTRAINT "platform_audit_checkpoints_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: platform_audit_events platform_audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "platform_audit_events"
    ADD CONSTRAINT "platform_audit_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: platform_plans platform_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "platform_plans"
    ADD CONSTRAINT "platform_plans_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: retention_enforcement_runs retention_enforcement_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "retention_enforcement_runs"
    ADD CONSTRAINT "retention_enforcement_runs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: retention_policies retention_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "retention_policies"
    ADD CONSTRAINT "retention_policies_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: schema_version schema_version_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "schema_version"
    ADD CONSTRAINT "schema_version_pkey" PRIMARY KEY (node_id);

--> statement-breakpoint

--
-- Name: seed_version seed_version_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "seed_version"
    ADD CONSTRAINT "seed_version_pkey" PRIMARY KEY (version);

--> statement-breakpoint

--
-- Name: app_config_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "app_config_key_idx" ON app_config USING btree (key);

--> statement-breakpoint

--
-- Name: app_instances_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "app_instances_status_idx" ON app_instances USING btree (status);

--> statement-breakpoint

--
-- Name: audit_legal_holds_actor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "audit_legal_holds_actor_idx" ON audit_legal_holds USING btree (actor_user_id);

--> statement-breakpoint

--
-- Name: audit_legal_holds_resource_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "audit_legal_holds_resource_idx" ON audit_legal_holds USING btree (resource_type, resource_id);

--> statement-breakpoint

--
-- Name: audit_legal_holds_scope_released_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "audit_legal_holds_scope_released_idx" ON audit_legal_holds USING btree (scope, released_at);

--> statement-breakpoint

--
-- Name: compliance_evidence_bundles_generated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "compliance_evidence_bundles_generated_at_idx" ON compliance_evidence_bundles USING btree (generated_at DESC);

--> statement-breakpoint

--
-- Name: compliance_evidence_bundles_org_generated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "compliance_evidence_bundles_org_generated_at_idx" ON compliance_evidence_bundles USING btree (organization_id, generated_at DESC);

--> statement-breakpoint

--
-- Name: control_plane_leases_holder_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "control_plane_leases_holder_idx" ON control_plane_leases USING btree (holder_id);

--> statement-breakpoint

--
-- Name: core_event_logs_emitted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "core_event_logs_emitted_at_idx" ON core_event_logs USING btree (emitted_at);

--> statement-breakpoint

--
-- Name: core_event_logs_event_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "core_event_logs_event_key_idx" ON core_event_logs USING btree (event_key);

--> statement-breakpoint

--
-- Name: core_event_logs_event_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "core_event_logs_event_name_idx" ON core_event_logs USING btree (event_name);

--> statement-breakpoint

--
-- Name: core_event_logs_namespace_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "core_event_logs_namespace_idx" ON core_event_logs USING btree (namespace);

--> statement-breakpoint

--
-- Name: dsar_requests_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "dsar_requests_status_created_idx" ON dsar_requests USING btree (status, created_at DESC);

--> statement-breakpoint

--
-- Name: dsar_requests_subject_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "dsar_requests_subject_created_idx" ON dsar_requests USING btree (subject_user_id, created_at DESC);

--> statement-breakpoint

--
-- Name: platform_audit_checkpoints_hash_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "platform_audit_checkpoints_hash_uniq" ON platform_audit_checkpoints USING btree (checkpoint_hash);

--> statement-breakpoint

--
-- Name: platform_audit_checkpoints_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "platform_audit_checkpoints_id_idx" ON platform_audit_checkpoints USING btree (id);

--> statement-breakpoint

--
-- Name: platform_audit_checkpoints_last_pruned_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "platform_audit_checkpoints_last_pruned_hash_idx" ON platform_audit_checkpoints USING btree (last_pruned_hash);

--> statement-breakpoint

--
-- Name: platform_audit_events_action_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "platform_audit_events_action_idx" ON platform_audit_events USING btree (action);

--> statement-breakpoint

--
-- Name: platform_audit_events_actor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "platform_audit_events_actor_idx" ON platform_audit_events USING btree (actor_user_id);

--> statement-breakpoint

--
-- Name: platform_audit_events_hash_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "platform_audit_events_hash_uniq" ON platform_audit_events USING btree (hash);

--> statement-breakpoint

--
-- Name: platform_audit_events_occurred_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "platform_audit_events_occurred_at_idx" ON platform_audit_events USING btree (occurred_at);

--> statement-breakpoint

--
-- Name: platform_audit_events_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "platform_audit_events_project_idx" ON platform_audit_events USING btree (project_id);

--> statement-breakpoint

--
-- Name: platform_audit_events_resource_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "platform_audit_events_resource_idx" ON platform_audit_events USING btree (resource_type, resource_id);

--> statement-breakpoint

--
-- Name: platform_audit_events_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "platform_audit_events_service_idx" ON platform_audit_events USING btree (service_id);

--> statement-breakpoint

--
-- Name: platform_plans_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "platform_plans_name_idx" ON platform_plans USING btree (name);

--> statement-breakpoint

--
-- Name: retention_enforcement_runs_scope_started_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "retention_enforcement_runs_scope_started_idx" ON retention_enforcement_runs USING btree (scope, started_at);

--> statement-breakpoint

--
-- Name: retention_policies_scope_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "retention_policies_scope_key" ON retention_policies USING btree (scope);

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

--> statement-breakpoint

CREATE OR REPLACE FUNCTION "public"."retention_enforcement_runs_fill_id"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."id" IS NULL THEN
        NEW."id" := nextval('public.retention_enforcement_runs_id_seq'::regclass);
    END IF;
    RETURN NEW;
END;
$$;

--> statement-breakpoint

DROP TRIGGER IF EXISTS "retention_enforcement_runs_fill_id" ON "public"."retention_enforcement_runs";

--> statement-breakpoint

CREATE TRIGGER "retention_enforcement_runs_fill_id" BEFORE INSERT ON "public"."retention_enforcement_runs" FOR EACH ROW EXECUTE FUNCTION "public"."retention_enforcement_runs_fill_id"();

--> statement-breakpoint

--
-- Name: upgrade_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "upgrade_runs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" text NOT NULL,
	"operation_id" text,
	"status" text NOT NULL,
	"channel" text,
	"current_version" text,
	"target_version" text NOT NULL,
	"image_source" text,
	"preflight" jsonb NOT NULL,
	"steps" jsonb NOT NULL,
	"backup_id" uuid,
	"backup_verified_at" timestamp with time zone,
	"attempts" integer DEFAULT 1 NOT NULL,
	"detail" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "upgrade_runs_channel_check" CHECK (((channel IS NULL) OR (channel = ANY (ARRAY['stable'::text, 'canary'::text])))),
	CONSTRAINT "upgrade_runs_image_source_check" CHECK (((image_source IS NULL) OR (image_source = ANY (ARRAY['registry'::text, 'local-build'::text])))),
	CONSTRAINT "upgrade_runs_status_check" CHECK ((status = ANY (ARRAY['planned'::text, 'backup_verified'::text, 'orchestrator_replaced'::text, 'tier_rolling'::text, 'agent_rolling'::text, 'succeeded'::text, 'rolled_back'::text, 'failed'::text])))
);

--> statement-breakpoint

--
-- Name: upgrade_runs upgrade_runs_operation_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "upgrade_runs"
    ADD CONSTRAINT "upgrade_runs_operation_id_unique" UNIQUE (operation_id);

--> statement-breakpoint

--
-- Name: upgrade_runs upgrade_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "upgrade_runs"
    ADD CONSTRAINT "upgrade_runs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: upgrade_runs upgrade_runs_plan_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "upgrade_runs"
    ADD CONSTRAINT "upgrade_runs_plan_id_unique" UNIQUE (plan_id);

--> statement-breakpoint

--
-- Name: upgrade_runs_status_updated_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "upgrade_runs_status_updated_idx" ON upgrade_runs USING btree (status, updated_at DESC);

--> statement-breakpoint

--
-- Name: upgrade_runs_target_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "upgrade_runs_target_idx" ON upgrade_runs USING btree (target_version, created_at DESC);


--> statement-breakpoint

--
-- Name: platform_backup_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "platform_backup_runs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"schedule_id" text DEFAULT 'default'::text NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"backup_id" uuid,
	"size_bytes" bigint,
	"sha256" text,
	"drill_status" text DEFAULT 'not-requested'::text NOT NULL,
	"drill_message" text,
	"pruned" integer DEFAULT 0 NOT NULL,
	"error" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "platform_backup_runs_drill_status_check" CHECK ((drill_status = ANY (ARRAY['not-requested'::text, 'passed'::text, 'failed'::text]))),
	CONSTRAINT "platform_backup_runs_status_check" CHECK ((status = ANY (ARRAY['running'::text, 'completed'::text, 'failed'::text]))),
	CONSTRAINT "platform_backup_runs_trigger_check" CHECK ((trigger = ANY (ARRAY['scheduled'::text, 'manual'::text])))
);

--> statement-breakpoint

--
-- Name: platform_backup_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "platform_backup_schedules" (
	"id" text DEFAULT 'default'::text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"interval_seconds" integer DEFAULT 86400 NOT NULL,
	"retention_keep" integer DEFAULT 7 NOT NULL,
	"drill_after" boolean DEFAULT true NOT NULL,
	"lease_owner" text,
	"lease_until" timestamp with time zone,
	"last_attempt_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_backup_id" uuid,
	"last_error" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_backup_schedules_interval_check" CHECK (((interval_seconds >= 300) AND (interval_seconds <= 2678400))),
	CONSTRAINT "platform_backup_schedules_retention_check" CHECK (((retention_keep >= 1) AND (retention_keep <= 100))),
	CONSTRAINT "platform_backup_schedules_singleton_check" CHECK ((id = 'default'::text))
);

--> statement-breakpoint

--
-- Name: platform_backup_runs platform_backup_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "platform_backup_runs"
    ADD CONSTRAINT "platform_backup_runs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: platform_backup_schedules platform_backup_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "platform_backup_schedules"
    ADD CONSTRAINT "platform_backup_schedules_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: platform_backup_runs_backup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "platform_backup_runs_backup_idx" ON platform_backup_runs USING btree (backup_id);

--> statement-breakpoint

--
-- Name: platform_backup_runs_started_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "platform_backup_runs_started_idx" ON platform_backup_runs USING btree (started_at DESC, id DESC);
