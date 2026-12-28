-- Baseline of the identity service's OWN database (database-per-service).
-- Generated from the real global schema, restricted to tables owned by identity.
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
-- Name: access_request_votes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "access_request_votes" (
	"request_id" uuid NOT NULL,
	"approver_id" text NOT NULL,
	"decision" text NOT NULL,
	"at" timestamp DEFAULT now() NOT NULL,
	"proof_hash" text
);

--> statement-breakpoint

--
-- Name: access_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "access_requests" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"permission" text NOT NULL,
	"requester_id" text NOT NULL,
	"via" text,
	"scope" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"action_hash" text NOT NULL,
	"reason" text NOT NULL,
	"required_approvals" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'pending'::text NOT NULL,
	"ttl_sec" integer NOT NULL,
	"expires_at" timestamp NOT NULL,
	"consumed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: account; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "account" (
	"id" text NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: alert_rule_states; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "alert_rule_states" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid NOT NULL,
	"subject_key" text NOT NULL,
	"condition_since" timestamp with time zone NOT NULL,
	"last_value" double precision,
	"last_seen_at" timestamp with time zone NOT NULL,
	"last_notified_at" timestamp with time zone,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: alert_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "alert_rules" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"scope" text NOT NULL,
	"project_id" uuid,
	"service_id" uuid,
	"environment_id" uuid,
	"condition_kind" text NOT NULL,
	"event_type" text,
	"metric" text,
	"comparator" text,
	"threshold" double precision,
	"duration_seconds" integer DEFAULT 0 NOT NULL,
	"severity" text NOT NULL,
	"routing" jsonb DEFAULT '{"channelIds": [], "allChannels": true}'::jsonb NOT NULL,
	"labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"cooldown_seconds" integer DEFAULT 900 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: alert_silences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "alert_silences" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"scope" text NOT NULL,
	"project_id" uuid,
	"service_id" uuid,
	"rule_id" uuid,
	"label_key" text,
	"label_value" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: analytics_report_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "analytics_report_configs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"metrics" jsonb NOT NULL,
	"filters" jsonb,
	"schedule" analytics_report_config_schedule DEFAULT 'none'::analytics_report_config_schedule NOT NULL,
	"recipients" jsonb DEFAULT '[]'::jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"format" analytics_report_format DEFAULT 'csv'::analytics_report_format NOT NULL
);

--> statement-breakpoint

--
-- Name: analytics_report_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "analytics_report_deliveries" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"config_id" uuid NOT NULL,
	"report_id" uuid,
	"status" report_delivery_status NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"recipients" jsonb NOT NULL,
	"format" text NOT NULL,
	"size_bytes" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"error_message" text,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: analytics_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "analytics_reports" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"status" analytics_report_status DEFAULT 'pending'::analytics_report_status NOT NULL,
	"format" analytics_report_format DEFAULT 'json'::analytics_report_format NOT NULL,
	"period_start" timestamp NOT NULL,
	"period_end" timestamp NOT NULL,
	"sections" jsonb DEFAULT '[]'::jsonb,
	"content" jsonb,
	"size_bytes" integer DEFAULT 0,
	"error_message" text,
	"generated_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"config_id" uuid
);

--> statement-breakpoint

--
-- Name: apikey; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "apikey" (
	"id" text NOT NULL,
	"config_id" text DEFAULT 'default'::text NOT NULL,
	"name" text,
	"start" text,
	"reference_id" text NOT NULL,
	"prefix" text,
	"key" text NOT NULL,
	"refill_interval" integer,
	"refill_amount" integer,
	"last_refill_at" timestamp,
	"enabled" boolean DEFAULT true,
	"rate_limit_enabled" boolean DEFAULT true,
	"rate_limit_time_window" integer DEFAULT 3600000,
	"rate_limit_max" integer DEFAULT 1000,
	"request_count" integer DEFAULT 0,
	"remaining" integer,
	"last_request" timestamp,
	"expires_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"permissions" text,
	"metadata" text,
	"scope_type" text DEFAULT 'platform'::text NOT NULL,
	"scope_id" text,
	"scope_project_id" text,
	"rotated_from_id" text,
	"rotated_to_id" text,
	"rotation_ends_at" timestamp,
	"revoked_at" timestamp,
	"organization_id" text
);

--> statement-breakpoint

--
-- Name: auth_audit_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "auth_audit_events" (
	"id" bigint NOT NULL,
	"action" text NOT NULL,
	"actor_id" text,
	"target_id" text,
	"ip" text,
	"user_agent" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: auth_audit_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "auth_audit_events_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: auth_audit_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "auth_audit_events_id_seq" OWNED BY "auth_audit_events"."id";

--> statement-breakpoint

--
-- Name: auth_email_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "auth_email_deliveries" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"outbox_id" uuid NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"attempted_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: auth_email_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "auth_email_outbox" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"template" text NOT NULL,
	"recipient" text NOT NULL,
	"subject" text NOT NULL,
	"body_text" text NOT NULL,
	"body_html" text NOT NULL,
	"payload" jsonb,
	"status" text DEFAULT 'pending'::text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp DEFAULT now() NOT NULL,
	"last_error" text,
	"sent_at" timestamp,
	"dedupe_key" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: auth_mfa_policy; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "auth_mfa_policy" (
	"id" text DEFAULT 'platform'::text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"factor" text DEFAULT 'either'::text NOT NULL,
	"roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"projects" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_mfa_policy_factor_check" CHECK ((factor = ANY (ARRAY['totp'::text, 'passkey'::text, 'either'::text])))
);

--> statement-breakpoint

--
-- Name: authz_decisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "authz_decisions" (
	"id" bigint NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_id" text NOT NULL,
	"actor_role" text,
	"permission" text NOT NULL,
	"resource" text NOT NULL,
	"action" text NOT NULL,
	"scope_kind" text NOT NULL,
	"scope_id" text,
	"decision" text NOT NULL,
	"mode" text NOT NULL,
	"enforced" boolean NOT NULL,
	"would_status" integer NOT NULL,
	"reason" text NOT NULL,
	"undeclared" boolean DEFAULT false NOT NULL,
	"correlation_id" text,
	CONSTRAINT "authz_decisions_decision_check" CHECK ((decision = ANY (ARRAY['allow'::text, 'deny'::text]))),
	CONSTRAINT "authz_decisions_mode_check" CHECK ((mode = ANY (ARRAY['shadow'::text, 'enforce'::text])))
);

--> statement-breakpoint

--
-- Name: authz_decisions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "authz_decisions_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: authz_decisions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "authz_decisions_id_seq" OWNED BY "authz_decisions"."id";

--> statement-breakpoint

--
-- Name: authz_epoch; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "authz_epoch" (
	"id" text NOT NULL,
	"value" bigint DEFAULT 1 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: authz_grant_conditions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "authz_grant_conditions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"grant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "authz_grant_conditions_kind_check" CHECK ((kind = ANY (ARRAY['owner'::text, 'environment'::text, 'time'::text, 'ip'::text])))
);

--> statement-breakpoint

--
-- Name: authz_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "authz_grants" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"role_id" uuid,
	"permissions" jsonb,
	"effect" text NOT NULL,
	"scope_type" text NOT NULL,
	"scope_id" text,
	"scope_selector" jsonb,
	"condition" jsonb,
	"source" text NOT NULL,
	"granted_by" text,
	"dedupe_key" text,
	"not_before" timestamp,
	"expires_at" timestamp,
	"revoked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "authz_grants_effect_check" CHECK ((effect = ANY (ARRAY['allow'::text, 'deny'::text]))),
	CONSTRAINT "authz_grants_role_xor_permissions" CHECK ((num_nonnulls(role_id, permissions) = 1)),
	CONSTRAINT "authz_grants_scope_type_check" CHECK ((scope_type = ANY (ARRAY['platform'::text, 'project'::text, 'group'::text, 'environment'::text, 'service'::text, 'node'::text, 'node_selector'::text])))
);

--> statement-breakpoint

--
-- Name: authz_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "authz_policies" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"mode" text DEFAULT 'shadow'::text NOT NULL,
	"effect" text NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"match" jsonb NOT NULL,
	"condition" jsonb,
	"requirements" jsonb,
	"limit" jsonb,
	"builtin" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "authz_policies_effect_check" CHECK ((effect = ANY (ARRAY['deny'::text, 'require'::text, 'limit'::text]))),
	CONSTRAINT "authz_policies_mode_check" CHECK ((mode = ANY (ARRAY['off'::text, 'shadow'::text, 'enforce'::text])))
);

--> statement-breakpoint

--
-- Name: authz_role_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "authz_role_templates" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"label" text NOT NULL,
	"description" text,
	"scope_kind" text NOT NULL,
	"base_role_slug" text,
	"rank" integer DEFAULT 0 NOT NULL,
	"permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"kind" text DEFAULT 'system'::text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "authz_role_templates_kind_check" CHECK ((kind = ANY (ARRAY['system'::text, 'custom'::text]))),
	CONSTRAINT "authz_role_templates_scope_kind_check" CHECK ((scope_kind = ANY (ARRAY['platform'::text, 'project'::text, 'group'::text, 'environment'::text, 'service'::text, 'node'::text])))
);

--> statement-breakpoint

--
-- Name: authz_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "authz_roles" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"scope_kind" text NOT NULL,
	"permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"label" text,
	"description" text,
	"color" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"resource_id" text,
	"rank" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "authz_roles_kind_check" CHECK ((kind = ANY (ARRAY['system'::text, 'custom'::text])))
);

--> statement-breakpoint

--
-- Name: device_code; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "device_code" (
	"id" text NOT NULL,
	"device_code" text NOT NULL,
	"user_code" text NOT NULL,
	"user_id" text,
	"expires_at" timestamp NOT NULL,
	"status" text NOT NULL,
	"last_polled_at" timestamp,
	"polling_interval" integer,
	"client_id" text,
	"scope" text
);

--> statement-breakpoint

--
-- Name: invitations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "invitations" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"created_by" text,
	"expires_at" timestamp NOT NULL,
	"used_at" timestamp,
	"revoked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: maintenance_windows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "maintenance_windows" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"scope" text NOT NULL,
	"project_id" uuid,
	"service_id" uuid,
	"node_id" text,
	"schedule_kind" text DEFAULT 'one_off'::text NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"days" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"from_time" text DEFAULT '00:00'::text NOT NULL,
	"to_time" text DEFAULT '00:00'::text NOT NULL,
	"timezone" text DEFAULT 'UTC'::text NOT NULL,
	"suppress_notifications" boolean DEFAULT true NOT NULL,
	"deployment_action" text DEFAULT 'allow'::text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"reason" text,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: TABLE maintenance_windows; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE "maintenance_windows" IS 'One-off or recurring local-time windows that silence alerts and/or block or queue deployments. The release policy and the dispatcher read the same row.';

--> statement-breakpoint

--
-- Name: notification_channels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_channels" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"project_id" uuid,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"target" text,
	"signing_secret" text,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"event_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"secrets" text
);

--> statement-breakpoint

--
-- Name: COLUMN notification_channels.secrets; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "notification_channels"."secrets" IS 'Encrypted JSON credentials (token, userKey, apiKey, larkSecret). Never returned by a read.';

--> statement-breakpoint

--
-- Name: notification_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_deliveries" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"incident_id" uuid,
	"status" text NOT NULL,
	"status_code" integer,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"rule_id" uuid
);

--> statement-breakpoint

--
-- Name: COLUMN notification_deliveries.attempts; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "notification_deliveries"."attempts" IS 'HTTP attempts made by the adapter inside its bounded retry budget.';

--> statement-breakpoint

--
-- Name: notification_digest_queue; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_digest_queue" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"channel_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"resource_key" text NOT NULL,
	"project_id" uuid,
	"link" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending'::text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: TABLE notification_digest_queue; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE "notification_digest_queue" IS 'Events held for a person''s digest. (user_id, event_id) is unique so a retried outbox envelope cannot queue twice.';

--> statement-breakpoint

--
-- Name: notification_escalation_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_escalation_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"escalation_id" uuid NOT NULL,
	"step_id" uuid,
	"step_position" integer NOT NULL,
	"cycle" integer NOT NULL,
	"status" text NOT NULL,
	"scheduled_for" timestamp with time zone NOT NULL,
	"attempted_at" timestamp with time zone,
	"channel_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: notification_escalation_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_escalation_policies" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"schedule_id" uuid,
	"repeat_count" integer DEFAULT 0 NOT NULL,
	"repeat_after_minutes" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: notification_escalation_steps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_escalation_steps" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"policy_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"after_minutes" integer NOT NULL,
	"channel_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: notification_incident_escalations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_incident_escalations" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"notification_incident_id" uuid NOT NULL,
	"resource_key" text NOT NULL,
	"event_type" text NOT NULL,
	"policy_id" uuid,
	"schedule_id" uuid,
	"status" text DEFAULT 'active'::text NOT NULL,
	"cycle" integer DEFAULT 0 NOT NULL,
	"cycle_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"next_due_at" timestamp with time zone,
	"last_dispatched_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" text,
	"resolved_at" timestamp with time zone,
	"stopped_at" timestamp with time zone,
	"stop_reason" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: notification_incidents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_incidents" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" uuid NOT NULL,
	"resource_key" text NOT NULL,
	"event_type" text NOT NULL,
	"state" text DEFAULT 'open'::text NOT NULL,
	"last_notified_at" timestamp,
	"notify_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: notification_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_preferences" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"email_enabled" boolean DEFAULT true NOT NULL,
	"event_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"min_severity" text,
	"quiet_hours_enabled" boolean DEFAULT false NOT NULL,
	"quiet_hours_start" text DEFAULT '22:00'::text NOT NULL,
	"quiet_hours_end" text DEFAULT '07:00'::text NOT NULL,
	"quiet_hours_timezone" text DEFAULT 'UTC'::text NOT NULL,
	"quiet_hours_allow_critical" boolean DEFAULT true NOT NULL,
	"digest_cadence" text DEFAULT 'immediate'::text NOT NULL,
	"digest_hour" integer DEFAULT 9 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: TABLE notification_preferences; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE "notification_preferences" IS 'Per-person event subscriptions, quiet hours and digest cadence. The dispatcher materializes a managed personal email channel from this row.';

--> statement-breakpoint

--
-- Name: on_call_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "on_call_overrides" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"schedule_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"reason" text,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: on_call_schedule_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "on_call_schedule_members" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"schedule_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: on_call_schedules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "on_call_schedules" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"timezone" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"rotation_anchor" date NOT NULL,
	"handoff_weekday" integer DEFAULT 1 NOT NULL,
	"handoff_time" text DEFAULT '09:00'::text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: organization; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "organization" (
	"id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"logo" text,
	"metadata" text,
	"created_by" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: organization_invitation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "organization_invitation" (
	"id" text NOT NULL,
	"organization_id" text NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"status" text DEFAULT 'pending'::text NOT NULL,
	"token_hash" text NOT NULL,
	"inviter_id" text NOT NULL,
	"accepted_by" text,
	"accepted_at" timestamp with time zone,
	"declined_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_invitation_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text, 'viewer'::text]))),
	CONSTRAINT "organization_invitation_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'declined'::text, 'revoked'::text, 'expired'::text])))
);

--> statement-breakpoint

--
-- Name: organization_member; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "organization_member" (
	"id" text NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'member'::text NOT NULL,
	"invited_by" text,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_member_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text, 'viewer'::text])))
);

--> statement-breakpoint

--
-- Name: organization_role_binding; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "organization_role_binding" (
	"id" text NOT NULL,
	"organization_id" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"role" text NOT NULL,
	"scope_type" text DEFAULT 'organization'::text NOT NULL,
	"scope_id" text,
	"granted_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_role_binding_role_check" CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text, 'viewer'::text]))),
	CONSTRAINT "organization_role_binding_scope_type_check" CHECK ((scope_type = ANY (ARRAY['organization'::text, 'project'::text, 'environment'::text, 'service'::text]))),
	CONSTRAINT "organization_role_binding_subject_type_check" CHECK ((subject_type = ANY (ARRAY['user'::text, 'group'::text, 'service'::text])))
);

--> statement-breakpoint

--
-- Name: passkey; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "passkey" (
	"id" text NOT NULL,
	"name" text,
	"public_key" text NOT NULL,
	"user_id" text NOT NULL,
	"credential_id" text NOT NULL,
	"counter" integer NOT NULL,
	"device_type" text NOT NULL,
	"backed_up" boolean NOT NULL,
	"transports" text,
	"created_at" timestamp,
	"aaguid" text
);

--> statement-breakpoint

--
-- Name: platform_invite; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "platform_invite" (
	"id" text NOT NULL,
	"token" text NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp NOT NULL,
	"expires_at" timestamp NOT NULL,
	"used_at" timestamp,
	"invited_user_id" text NOT NULL
);

--> statement-breakpoint

--
-- Name: push_subscription; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "push_subscription" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"device_name" text,
	"user_agent" text,
	"is_active" boolean NOT NULL,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"last_used_at" timestamp
);

--> statement-breakpoint

--
-- Name: role_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "role_rules" (
	"id" text NOT NULL,
	"role_name" text NOT NULL,
	"resource_rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "roles" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"scope" text NOT NULL,
	"rank" integer NOT NULL,
	"label" text NOT NULL,
	"description" text,
	"color" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: scim_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "scim_groups" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"display_name" text NOT NULL,
	"external_id" text,
	"role" text,
	"members" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: scim_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "scim_tokens" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" text,
	"last_used_at" timestamp,
	"revoked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: scim_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "scim_users" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"external_id" text,
	"user_name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: session; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "session" (
	"id" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"impersonated_by" text,
	"impersonation_writes" boolean DEFAULT false,
	"active_organization_id" text
);

--> statement-breakpoint

--
-- Name: sso_providers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "sso_providers" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"provider_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'oidc'::text NOT NULL,
	"discovery_url" text,
	"authorization_url" text,
	"token_url" text,
	"user_info_url" text,
	"client_id" text NOT NULL,
	"client_secret_sealed" text NOT NULL,
	"scopes" jsonb DEFAULT '["openid", "email", "profile"]'::jsonb NOT NULL,
	"email_domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"group_claim" text DEFAULT 'groups'::text NOT NULL,
	"role_mappings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"default_role" text,
	"jit_provisioning" boolean DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: step_up_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "step_up_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"session_id" text NOT NULL,
	"user_id" text NOT NULL,
	"method" text NOT NULL,
	"reason" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"verified_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: two_factor; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "two_factor" (
	"id" text NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" text NOT NULL,
	"verified" boolean DEFAULT true,
	"failed_verification_count" integer DEFAULT 0,
	"locked_until" timestamp
);

--> statement-breakpoint

--
-- Name: user; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "user" (
	"id" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"role" text DEFAULT 'user'::text NOT NULL,
	"banned" boolean DEFAULT false,
	"ban_reason" text,
	"ban_expires" timestamp,
	"two_factor_enabled" boolean DEFAULT false
);

--> statement-breakpoint

--
-- Name: user_vapid_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "user_vapid_keys" (
	"id" text NOT NULL,
	"user_id" text NOT NULL,
	"public_key" text NOT NULL,
	"private_key" text NOT NULL,
	"subject" text,
	"created_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: verification; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "verification" (
	"id" text NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: auth_audit_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "auth_audit_events" ALTER COLUMN "id" SET DEFAULT nextval('public.auth_audit_events_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: authz_decisions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "authz_decisions" ALTER COLUMN "id" SET DEFAULT nextval('public.authz_decisions_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: access_request_votes access_request_votes_request_id_approver_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "access_request_votes"
    ADD CONSTRAINT "access_request_votes_request_id_approver_id_pk" PRIMARY KEY (request_id, approver_id);

--> statement-breakpoint

--
-- Name: access_requests access_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "access_requests"
    ADD CONSTRAINT "access_requests_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: account account_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "account"
    ADD CONSTRAINT "account_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: alert_rule_states alert_rule_states_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "alert_rule_states"
    ADD CONSTRAINT "alert_rule_states_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: alert_rules alert_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "alert_rules"
    ADD CONSTRAINT "alert_rules_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: alert_silences alert_silences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "alert_silences"
    ADD CONSTRAINT "alert_silences_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: analytics_report_configs analytics_report_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "analytics_report_configs"
    ADD CONSTRAINT "analytics_report_configs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: analytics_report_deliveries analytics_report_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "analytics_report_deliveries"
    ADD CONSTRAINT "analytics_report_deliveries_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: analytics_reports analytics_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "analytics_reports"
    ADD CONSTRAINT "analytics_reports_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: apikey apikey_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "apikey"
    ADD CONSTRAINT "apikey_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: auth_audit_events auth_audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "auth_audit_events"
    ADD CONSTRAINT "auth_audit_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: auth_email_deliveries auth_email_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "auth_email_deliveries"
    ADD CONSTRAINT "auth_email_deliveries_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: auth_email_outbox auth_email_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "auth_email_outbox"
    ADD CONSTRAINT "auth_email_outbox_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: auth_mfa_policy auth_mfa_policy_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "auth_mfa_policy"
    ADD CONSTRAINT "auth_mfa_policy_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: authz_decisions authz_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "authz_decisions"
    ADD CONSTRAINT "authz_decisions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: authz_epoch authz_epoch_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "authz_epoch"
    ADD CONSTRAINT "authz_epoch_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: authz_grant_conditions authz_grant_conditions_grant_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "authz_grant_conditions"
    ADD CONSTRAINT "authz_grant_conditions_grant_id_key" UNIQUE (grant_id);

--> statement-breakpoint

--
-- Name: authz_grant_conditions authz_grant_conditions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "authz_grant_conditions"
    ADD CONSTRAINT "authz_grant_conditions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: authz_grants authz_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "authz_grants"
    ADD CONSTRAINT "authz_grants_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: authz_policies authz_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "authz_policies"
    ADD CONSTRAINT "authz_policies_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: authz_role_templates authz_role_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "authz_role_templates"
    ADD CONSTRAINT "authz_role_templates_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: authz_role_templates authz_role_templates_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "authz_role_templates"
    ADD CONSTRAINT "authz_role_templates_slug_key" UNIQUE (slug);

--> statement-breakpoint

--
-- Name: authz_roles authz_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "authz_roles"
    ADD CONSTRAINT "authz_roles_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: device_code device_code_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "device_code"
    ADD CONSTRAINT "device_code_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: invitations invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "invitations"
    ADD CONSTRAINT "invitations_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: invitations invitations_token_hash_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "invitations"
    ADD CONSTRAINT "invitations_token_hash_unique" UNIQUE (token_hash);

--> statement-breakpoint

--
-- Name: maintenance_windows maintenance_windows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "maintenance_windows"
    ADD CONSTRAINT "maintenance_windows_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_channels notification_channels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_channels"
    ADD CONSTRAINT "notification_channels_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_deliveries notification_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_deliveries"
    ADD CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_digest_queue notification_digest_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_digest_queue"
    ADD CONSTRAINT "notification_digest_queue_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_escalation_events notification_escalation_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_escalation_events"
    ADD CONSTRAINT "notification_escalation_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_escalation_policies notification_escalation_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_escalation_policies"
    ADD CONSTRAINT "notification_escalation_policies_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_escalation_steps notification_escalation_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_escalation_steps"
    ADD CONSTRAINT "notification_escalation_steps_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_incident_escalations notification_incident_escalations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_incident_escalations"
    ADD CONSTRAINT "notification_incident_escalations_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_incidents notification_incidents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_incidents"
    ADD CONSTRAINT "notification_incidents_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_preferences notification_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_preferences"
    ADD CONSTRAINT "notification_preferences_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_preferences notification_preferences_user_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_preferences"
    ADD CONSTRAINT "notification_preferences_user_id_unique" UNIQUE (user_id);

--> statement-breakpoint

--
-- Name: on_call_overrides on_call_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "on_call_overrides"
    ADD CONSTRAINT "on_call_overrides_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: on_call_schedule_members on_call_schedule_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "on_call_schedule_members"
    ADD CONSTRAINT "on_call_schedule_members_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: on_call_schedules on_call_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "on_call_schedules"
    ADD CONSTRAINT "on_call_schedules_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: role_rules org_role_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "role_rules"
    ADD CONSTRAINT "org_role_rules_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: organization_invitation organization_invitation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "organization_invitation"
    ADD CONSTRAINT "organization_invitation_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: organization_invitation organization_invitation_token_hash_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "organization_invitation"
    ADD CONSTRAINT "organization_invitation_token_hash_unique" UNIQUE (token_hash);

--> statement-breakpoint

--
-- Name: organization_member organization_member_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "organization_member"
    ADD CONSTRAINT "organization_member_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: organization organization_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "organization"
    ADD CONSTRAINT "organization_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: organization_role_binding organization_role_binding_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "organization_role_binding"
    ADD CONSTRAINT "organization_role_binding_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: passkey passkey_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "passkey"
    ADD CONSTRAINT "passkey_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: platform_invite platform_invite_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "platform_invite"
    ADD CONSTRAINT "platform_invite_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: platform_invite platform_invite_token_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "platform_invite"
    ADD CONSTRAINT "platform_invite_token_unique" UNIQUE (token);

--> statement-breakpoint

--
-- Name: push_subscription push_subscription_endpoint_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "push_subscription"
    ADD CONSTRAINT "push_subscription_endpoint_unique" UNIQUE (endpoint);

--> statement-breakpoint

--
-- Name: push_subscription push_subscription_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "push_subscription"
    ADD CONSTRAINT "push_subscription_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "roles"
    ADD CONSTRAINT "roles_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: scim_groups scim_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "scim_groups"
    ADD CONSTRAINT "scim_groups_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: scim_tokens scim_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "scim_tokens"
    ADD CONSTRAINT "scim_tokens_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: scim_users scim_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "scim_users"
    ADD CONSTRAINT "scim_users_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: session session_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "session"
    ADD CONSTRAINT "session_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: session session_token_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "session"
    ADD CONSTRAINT "session_token_unique" UNIQUE (token);

--> statement-breakpoint

--
-- Name: sso_providers sso_providers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "sso_providers"
    ADD CONSTRAINT "sso_providers_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: step_up_events step_up_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "step_up_events"
    ADD CONSTRAINT "step_up_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: two_factor two_factor_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "two_factor"
    ADD CONSTRAINT "two_factor_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: user user_email_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "user"
    ADD CONSTRAINT "user_email_unique" UNIQUE (email);

--> statement-breakpoint

--
-- Name: user user_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "user"
    ADD CONSTRAINT "user_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: user_vapid_keys user_vapid_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "user_vapid_keys"
    ADD CONSTRAINT "user_vapid_keys_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: user_vapid_keys user_vapid_keys_user_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "user_vapid_keys"
    ADD CONSTRAINT "user_vapid_keys_user_id_unique" UNIQUE (user_id);

--> statement-breakpoint

--
-- Name: verification verification_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "verification"
    ADD CONSTRAINT "verification_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: account_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "account_userId_idx" ON account USING btree (user_id);

--> statement-breakpoint

--
-- Name: alert_rule_states_rule_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "alert_rule_states_rule_idx" ON alert_rule_states USING btree (rule_id);

--> statement-breakpoint

--
-- Name: alert_rule_states_rule_subject_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "alert_rule_states_rule_subject_key" ON alert_rule_states USING btree (rule_id, subject_key);

--> statement-breakpoint

--
-- Name: alert_rules_condition_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "alert_rules_condition_idx" ON alert_rules USING btree (condition_kind, event_type, metric);

--> statement-breakpoint

--
-- Name: alert_rules_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "alert_rules_enabled_idx" ON alert_rules USING btree (enabled);

--> statement-breakpoint

--
-- Name: alert_rules_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "alert_rules_scope_idx" ON alert_rules USING btree (scope, project_id, service_id);

--> statement-breakpoint

--
-- Name: alert_silences_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "alert_silences_scope_idx" ON alert_silences USING btree (scope, project_id, service_id, rule_id);

--> statement-breakpoint

--
-- Name: alert_silences_window_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "alert_silences_window_idx" ON alert_silences USING btree (starts_at, ends_at);

--> statement-breakpoint

--
-- Name: analytics_report_configs_schedule_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "analytics_report_configs_schedule_idx" ON analytics_report_configs USING btree (schedule);

--> statement-breakpoint

--
-- Name: analytics_report_deliveries_config_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "analytics_report_deliveries_config_created_idx" ON analytics_report_deliveries USING btree (config_id, created_at);

--> statement-breakpoint

--
-- Name: analytics_report_deliveries_config_period_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "analytics_report_deliveries_config_period_uniq" ON analytics_report_deliveries USING btree (config_id, period_start);

--> statement-breakpoint

--
-- Name: analytics_report_deliveries_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "analytics_report_deliveries_status_idx" ON analytics_report_deliveries USING btree (status);

--> statement-breakpoint

--
-- Name: analytics_reports_config_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "analytics_reports_config_idx" ON analytics_reports USING btree (config_id);

--> statement-breakpoint

--
-- Name: analytics_reports_period_start_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "analytics_reports_period_start_idx" ON analytics_reports USING btree (period_start);

--> statement-breakpoint

--
-- Name: analytics_reports_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "analytics_reports_status_idx" ON analytics_reports USING btree (status);

--> statement-breakpoint

--
-- Name: apikey_configId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "apikey_configId_idx" ON apikey USING btree (config_id);

--> statement-breakpoint

--
-- Name: apikey_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "apikey_key_idx" ON apikey USING btree (key);

--> statement-breakpoint

--
-- Name: apikey_organization_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "apikey_organization_id_idx" ON apikey USING btree (organization_id);

--> statement-breakpoint

--
-- Name: apikey_referenceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "apikey_referenceId_idx" ON apikey USING btree (reference_id);

--> statement-breakpoint

--
-- Name: apikey_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "apikey_scope_idx" ON apikey USING btree (scope_type, scope_id);

--> statement-breakpoint

--
-- Name: auth_audit_events_action_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "auth_audit_events_action_idx" ON auth_audit_events USING btree (action);

--> statement-breakpoint

--
-- Name: auth_audit_events_actor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "auth_audit_events_actor_idx" ON auth_audit_events USING btree (actor_id);

--> statement-breakpoint

--
-- Name: auth_audit_events_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "auth_audit_events_created_at_idx" ON auth_audit_events USING btree (created_at);

--> statement-breakpoint

--
-- Name: auth_audit_events_target_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "auth_audit_events_target_idx" ON auth_audit_events USING btree (target_id);

--> statement-breakpoint

--
-- Name: auth_email_deliveries_outbox_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "auth_email_deliveries_outbox_idx" ON auth_email_deliveries USING btree (outbox_id, attempted_at);

--> statement-breakpoint

--
-- Name: auth_email_outbox_dedupe_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "auth_email_outbox_dedupe_idx" ON auth_email_outbox USING btree (dedupe_key);

--> statement-breakpoint

--
-- Name: auth_email_outbox_pending_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "auth_email_outbox_pending_idx" ON auth_email_outbox USING btree (status, next_attempt_at);

--> statement-breakpoint

--
-- Name: authz_decisions_actor_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_decisions_actor_at_idx" ON authz_decisions USING btree (actor_id, at DESC);

--> statement-breakpoint

--
-- Name: authz_decisions_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_decisions_at_idx" ON authz_decisions USING btree (at DESC);

--> statement-breakpoint

--
-- Name: authz_decisions_permission_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_decisions_permission_at_idx" ON authz_decisions USING btree (permission, at DESC);

--> statement-breakpoint

--
-- Name: authz_decisions_retention_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_decisions_retention_idx" ON authz_decisions USING btree (id);

--> statement-breakpoint

--
-- Name: authz_grant_conditions_kind_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_grant_conditions_kind_idx" ON authz_grant_conditions USING btree (kind);

--> statement-breakpoint

--
-- Name: authz_grants_dedupe_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "authz_grants_dedupe_key_idx" ON authz_grants USING btree (dedupe_key) WHERE (dedupe_key IS NOT NULL);

--> statement-breakpoint

--
-- Name: authz_grants_expires_at_live_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_grants_expires_at_live_idx" ON authz_grants USING btree (expires_at) WHERE ((revoked_at IS NULL) AND (expires_at IS NOT NULL));

--> statement-breakpoint

--
-- Name: authz_grants_live_role_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "authz_grants_live_role_uidx" ON authz_grants USING btree (subject_type, subject_id, role_id, scope_type, COALESCE(scope_id, ''::text)) WHERE ((revoked_at IS NULL) AND (role_id IS NOT NULL));

--> statement-breakpoint

--
-- Name: authz_grants_role_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_grants_role_idx" ON authz_grants USING btree (role_id);

--> statement-breakpoint

--
-- Name: authz_grants_role_live_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_grants_role_live_idx" ON authz_grants USING btree (role_id) WHERE (revoked_at IS NULL);

--> statement-breakpoint

--
-- Name: authz_grants_scope_live_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_grants_scope_live_idx" ON authz_grants USING btree (scope_type, scope_id) WHERE (revoked_at IS NULL);

--> statement-breakpoint

--
-- Name: authz_grants_subject_live_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_grants_subject_live_idx" ON authz_grants USING btree (subject_type, subject_id) WHERE (revoked_at IS NULL);

--> statement-breakpoint

--
-- Name: authz_policies_priority_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_policies_priority_idx" ON authz_policies USING btree (enabled, priority);

--> statement-breakpoint

--
-- Name: authz_role_templates_scope_kind_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_role_templates_scope_kind_idx" ON authz_role_templates USING btree (scope_kind, kind);

--> statement-breakpoint

--
-- Name: authz_roles_kind_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_roles_kind_idx" ON authz_roles USING btree (kind);

--> statement-breakpoint

--
-- Name: authz_roles_name_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "authz_roles_name_uidx" ON authz_roles USING btree (name);

--> statement-breakpoint

--
-- Name: authz_roles_scope_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "authz_roles_scope_name_idx" ON authz_roles USING btree (scope_kind, name);

--> statement-breakpoint

--
-- Name: authz_roles_scope_resource_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "authz_roles_scope_resource_idx" ON authz_roles USING btree (scope_kind, resource_id);

--> statement-breakpoint

--
-- Name: deviceCode_deviceCode_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "deviceCode_deviceCode_uidx" ON device_code USING btree (device_code);

--> statement-breakpoint

--
-- Name: deviceCode_userCode_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "deviceCode_userCode_uidx" ON device_code USING btree (user_code);

--> statement-breakpoint

--
-- Name: invitations_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "invitations_email_idx" ON invitations USING btree (email);

--> statement-breakpoint

--
-- Name: invitations_pending_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "invitations_pending_idx" ON invitations USING btree (expires_at, used_at);

--> statement-breakpoint

--
-- Name: maintenance_windows_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "maintenance_windows_enabled_idx" ON maintenance_windows USING btree (enabled);

--> statement-breakpoint

--
-- Name: maintenance_windows_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "maintenance_windows_scope_idx" ON maintenance_windows USING btree (scope, project_id, service_id);

--> statement-breakpoint

--
-- Name: maintenance_windows_starts_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "maintenance_windows_starts_idx" ON maintenance_windows USING btree (starts_at);

--> statement-breakpoint

--
-- Name: notification_channels_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_channels_enabled_idx" ON notification_channels USING btree (enabled);

--> statement-breakpoint

--
-- Name: notification_channels_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_channels_project_idx" ON notification_channels USING btree (project_id);

--> statement-breakpoint

--
-- Name: notification_channels_user_email_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "notification_channels_user_email_key" ON notification_channels USING btree (name) WHERE (name ~~ 'user-email:%'::text);

--> statement-breakpoint

--
-- Name: notification_deliveries_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_deliveries_created_idx" ON notification_deliveries USING btree (created_at);

--> statement-breakpoint

--
-- Name: notification_deliveries_event_channel_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "notification_deliveries_event_channel_key" ON notification_deliveries USING btree (event_id, channel_id);

--> statement-breakpoint

--
-- Name: notification_deliveries_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_deliveries_event_idx" ON notification_deliveries USING btree (event_id);

--> statement-breakpoint

--
-- Name: notification_deliveries_rule_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_deliveries_rule_idx" ON notification_deliveries USING btree (rule_id);

--> statement-breakpoint

--
-- Name: notification_digest_queue_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_digest_queue_due_idx" ON notification_digest_queue USING btree (status, due_at);

--> statement-breakpoint

--
-- Name: notification_digest_queue_user_event_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "notification_digest_queue_user_event_key" ON notification_digest_queue USING btree (user_id, event_id);

--> statement-breakpoint

--
-- Name: notification_digest_queue_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_digest_queue_user_idx" ON notification_digest_queue USING btree (user_id);

--> statement-breakpoint

--
-- Name: notification_escalation_events_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_escalation_events_created_idx" ON notification_escalation_events USING btree (created_at);

--> statement-breakpoint

--
-- Name: notification_escalation_events_escalation_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_escalation_events_escalation_idx" ON notification_escalation_events USING btree (escalation_id, created_at);

--> statement-breakpoint

--
-- Name: notification_escalation_events_step_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "notification_escalation_events_step_key" ON notification_escalation_events USING btree (escalation_id, step_id, cycle);

--> statement-breakpoint

--
-- Name: notification_escalation_policies_default_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "notification_escalation_policies_default_key" ON notification_escalation_policies USING btree (is_default) WHERE (is_default = true);

--> statement-breakpoint

--
-- Name: notification_escalation_policies_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_escalation_policies_enabled_idx" ON notification_escalation_policies USING btree (enabled);

--> statement-breakpoint

--
-- Name: notification_escalation_steps_position_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "notification_escalation_steps_position_key" ON notification_escalation_steps USING btree (policy_id, "position");

--> statement-breakpoint

--
-- Name: notification_incident_escalations_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_incident_escalations_created_idx" ON notification_incident_escalations USING btree (created_at);

--> statement-breakpoint

--
-- Name: notification_incident_escalations_incident_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "notification_incident_escalations_incident_key" ON notification_incident_escalations USING btree (notification_incident_id);

--> statement-breakpoint

--
-- Name: notification_incident_escalations_resource_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_incident_escalations_resource_idx" ON notification_incident_escalations USING btree (resource_key);

--> statement-breakpoint

--
-- Name: notification_incident_escalations_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_incident_escalations_status_idx" ON notification_incident_escalations USING btree (status);

--> statement-breakpoint

--
-- Name: notification_incidents_channel_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_incidents_channel_idx" ON notification_incidents USING btree (channel_id);

--> statement-breakpoint

--
-- Name: notification_incidents_open_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "notification_incidents_open_key" ON notification_incidents USING btree (channel_id, resource_key) WHERE (state = 'open'::text);

--> statement-breakpoint

--
-- Name: notification_incidents_state_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_incidents_state_idx" ON notification_incidents USING btree (state);

--> statement-breakpoint

--
-- Name: notification_preferences_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_preferences_enabled_idx" ON notification_preferences USING btree (enabled);

--> statement-breakpoint

--
-- Name: on_call_overrides_schedule_starts_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "on_call_overrides_schedule_starts_idx" ON on_call_overrides USING btree (schedule_id, starts_at);

--> statement-breakpoint

--
-- Name: on_call_overrides_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "on_call_overrides_user_idx" ON on_call_overrides USING btree (user_id);

--> statement-breakpoint

--
-- Name: on_call_schedule_members_position_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "on_call_schedule_members_position_key" ON on_call_schedule_members USING btree (schedule_id, "position");

--> statement-breakpoint

--
-- Name: on_call_schedule_members_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "on_call_schedule_members_user_idx" ON on_call_schedule_members USING btree (user_id);

--> statement-breakpoint

--
-- Name: on_call_schedule_members_user_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "on_call_schedule_members_user_key" ON on_call_schedule_members USING btree (schedule_id, user_id);

--> statement-breakpoint

--
-- Name: on_call_schedules_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "on_call_schedules_enabled_idx" ON on_call_schedules USING btree (enabled);

--> statement-breakpoint

--
-- Name: organization_default_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "organization_default_uidx" ON organization USING btree (is_default) WHERE is_default;

--> statement-breakpoint

--
-- Name: organization_invitation_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "organization_invitation_email_idx" ON organization_invitation USING btree (email);

--> statement-breakpoint

--
-- Name: organization_invitation_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "organization_invitation_expires_idx" ON organization_invitation USING btree (expires_at);

--> statement-breakpoint

--
-- Name: organization_invitation_org_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "organization_invitation_org_idx" ON organization_invitation USING btree (organization_id);

--> statement-breakpoint

--
-- Name: organization_invitation_pending_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "organization_invitation_pending_uidx" ON organization_invitation USING btree (organization_id, email) WHERE (status = 'pending'::text);

--> statement-breakpoint

--
-- Name: organization_member_org_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "organization_member_org_idx" ON organization_member USING btree (organization_id);

--> statement-breakpoint

--
-- Name: organization_member_org_user_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "organization_member_org_user_uidx" ON organization_member USING btree (organization_id, user_id);

--> statement-breakpoint

--
-- Name: organization_member_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "organization_member_user_idx" ON organization_member USING btree (user_id);

--> statement-breakpoint

--
-- Name: organization_role_binding_org_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "organization_role_binding_org_idx" ON organization_role_binding USING btree (organization_id);

--> statement-breakpoint

--
-- Name: organization_role_binding_subject_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "organization_role_binding_subject_uidx" ON organization_role_binding USING btree (organization_id, subject_type, subject_id, role, scope_type, scope_id);

--> statement-breakpoint

--
-- Name: organization_slug_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "organization_slug_uidx" ON organization USING btree (slug);

--> statement-breakpoint

--
-- Name: passkey_credentialID_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "passkey_credentialID_idx" ON passkey USING btree (credential_id);

--> statement-breakpoint

--
-- Name: passkey_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "passkey_userId_idx" ON passkey USING btree (user_id);

--> statement-breakpoint

--
-- Name: role_rules_roleName_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "role_rules_roleName_uidx" ON role_rules USING btree (role_name);

--> statement-breakpoint

--
-- Name: roles_scope_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "roles_scope_name_idx" ON roles USING btree (scope, name);

--> statement-breakpoint

--
-- Name: scim_groups_display_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "scim_groups_display_name_idx" ON scim_groups USING btree (display_name);

--> statement-breakpoint

--
-- Name: scim_groups_external_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "scim_groups_external_id_idx" ON scim_groups USING btree (external_id);

--> statement-breakpoint

--
-- Name: scim_tokens_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "scim_tokens_hash_idx" ON scim_tokens USING btree (token_hash);

--> statement-breakpoint

--
-- Name: scim_users_external_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "scim_users_external_id_idx" ON scim_users USING btree (external_id);

--> statement-breakpoint

--
-- Name: scim_users_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "scim_users_user_id_idx" ON scim_users USING btree (user_id);

--> statement-breakpoint

--
-- Name: scim_users_user_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "scim_users_user_name_idx" ON scim_users USING btree (user_name);

--> statement-breakpoint

--
-- Name: session_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "session_userId_idx" ON session USING btree (user_id);

--> statement-breakpoint

--
-- Name: sso_providers_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "sso_providers_enabled_idx" ON sso_providers USING btree (enabled);

--> statement-breakpoint

--
-- Name: sso_providers_provider_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "sso_providers_provider_id_idx" ON sso_providers USING btree (provider_id);

--> statement-breakpoint

--
-- Name: step_up_events_session_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "step_up_events_session_idx" ON step_up_events USING btree (session_id, verified_at);

--> statement-breakpoint

--
-- Name: step_up_events_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "step_up_events_user_idx" ON step_up_events USING btree (user_id, verified_at);

--> statement-breakpoint

--
-- Name: twoFactor_secret_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "twoFactor_secret_idx" ON two_factor USING btree (secret);

--> statement-breakpoint

--
-- Name: twoFactor_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "twoFactor_userId_idx" ON two_factor USING btree (user_id);

--> statement-breakpoint

--
-- Name: verification_identifier_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "verification_identifier_idx" ON verification USING btree (identifier);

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

--
-- Name: oidc_workload_identities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "oidc_workload_identities" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"issuer" text NOT NULL,
	"subject" text NOT NULL,
	"audience" text NOT NULL,
	"name" text DEFAULT ''::text NOT NULL,
	"project_id" uuid,
	"environment_id" uuid,
	"service_id" uuid,
	"granted_role" text NOT NULL,
	"allowed_scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'active'::text NOT NULL,
	"max_ttl_seconds" integer,
	"last_exchanged_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oidc_workload_identities_row_version_check" CHECK ((row_version >= 1)),
	CONSTRAINT "oidc_workload_identities_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text, 'revoked'::text])))
);

--> statement-breakpoint

--
-- Name: operational_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "operational_reports" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"format" text NOT NULL,
	"status" text DEFAULT 'completed'::text NOT NULL,
	"title" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"content" text,
	"size_bytes" integer,
	"generated_by" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operational_reports_format_check" CHECK ((format = ANY (ARRAY['json'::text, 'csv'::text]))),
	CONSTRAINT "operational_reports_kind_check" CHECK ((kind = ANY (ARRAY['slo'::text, 'incident'::text]))),
	CONSTRAINT "operational_reports_status_check" CHECK ((status = ANY (ARRAY['completed'::text, 'failed'::text])))
);

--> statement-breakpoint

--
-- Name: user_locale_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "user_locale_preferences" (
	"user_id" text NOT NULL,
	"locale" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_locale_preferences_locale_check" CHECK ((locale = ANY (ARRAY['en'::text, 'de'::text])))
);

--> statement-breakpoint

--
-- Name: oidc_workload_identities oidc_workload_identities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "oidc_workload_identities"
    ADD CONSTRAINT "oidc_workload_identities_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: operational_reports operational_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "operational_reports"
    ADD CONSTRAINT "operational_reports_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: user_locale_preferences user_locale_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "user_locale_preferences"
    ADD CONSTRAINT "user_locale_preferences_pkey" PRIMARY KEY (user_id);

--> statement-breakpoint

--
-- Name: oidc_workload_identities_issuer_subject_audience_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "oidc_workload_identities_issuer_subject_audience_uidx" ON oidc_workload_identities USING btree (issuer, subject, audience);

--> statement-breakpoint

--
-- Name: oidc_workload_identities_org_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "oidc_workload_identities_org_idx" ON oidc_workload_identities USING btree (organization_id);

--> statement-breakpoint

--
-- Name: oidc_workload_identities_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "oidc_workload_identities_project_idx" ON oidc_workload_identities USING btree (project_id);

--> statement-breakpoint

--
-- Name: operational_reports_kind_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "operational_reports_kind_created_idx" ON operational_reports USING btree (kind, created_at);

--> statement-breakpoint

--
-- Name: incident_postmortem_actions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "incident_postmortem_actions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"postmortem_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"owner_user_id" text,
	"owner_label" text,
	"priority" text DEFAULT 'medium'::text NOT NULL,
	"status" text DEFAULT 'open'::text NOT NULL,
	"due_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incident_postmortem_actions_priority_check" CHECK ((priority = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text, 'urgent'::text]))),
	CONSTRAINT "incident_postmortem_actions_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'in_progress'::text, 'done'::text, 'cancelled'::text])))
);

--> statement-breakpoint

--
-- Name: incident_postmortems; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "incident_postmortems" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"incident_id" text NOT NULL,
	"resource_key" text NOT NULL,
	"organization_id" text,
	"status" text DEFAULT 'draft'::text NOT NULL,
	"title" text,
	"summary" text,
	"root_cause" text,
	"impact" text,
	"detection" text,
	"contributing_factors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"lessons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"timeline" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" text,
	"updated_by" text,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incident_postmortems_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'in_review'::text, 'approved'::text, 'published'::text])))
);

--> statement-breakpoint

--
-- Name: incident_postmortem_actions incident_postmortem_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "incident_postmortem_actions"
    ADD CONSTRAINT "incident_postmortem_actions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: incident_postmortems incident_postmortems_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "incident_postmortems"
    ADD CONSTRAINT "incident_postmortems_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: incident_postmortem_actions_postmortem_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "incident_postmortem_actions_postmortem_idx" ON incident_postmortem_actions USING btree (postmortem_id, "position");

--> statement-breakpoint

--
-- Name: incident_postmortem_actions_status_owner_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "incident_postmortem_actions_status_owner_idx" ON incident_postmortem_actions USING btree (status, owner_user_id);

--> statement-breakpoint

--
-- Name: incident_postmortems_incident_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "incident_postmortems_incident_uidx" ON incident_postmortems USING btree (incident_id);

--> statement-breakpoint

--
-- Name: incident_postmortems_resource_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "incident_postmortems_resource_created_idx" ON incident_postmortems USING btree (resource_key, created_at);

--> statement-breakpoint

--
-- Name: incident_postmortems_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "incident_postmortems_status_idx" ON incident_postmortems USING btree (status);

--> statement-breakpoint

--
-- Name: access_review_event_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "access_review_event_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: access_review_campaign; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "access_review_campaign" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"scope" text NOT NULL,
	"project_id" text,
	"status" text DEFAULT 'draft'::text NOT NULL,
	"recurrence" text DEFAULT 'none'::text NOT NULL,
	"due_at" timestamp with time zone,
	"reviewer_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" text NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"previous_campaign_id" uuid,
	"next_due_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_review_campaign_recurrence_check" CHECK ((recurrence = ANY (ARRAY['none'::text, 'monthly'::text, 'quarterly'::text, 'annual'::text]))),
	CONSTRAINT "access_review_campaign_scope_check" CHECK ((scope = ANY (ARRAY['organization'::text, 'project'::text]))),
	CONSTRAINT "access_review_campaign_scope_project_check" CHECK ((((scope = 'organization'::text) AND (project_id IS NULL)) OR ((scope = 'project'::text) AND (project_id IS NOT NULL)))),
	CONSTRAINT "access_review_campaign_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'completed'::text, 'cancelled'::text])))
);

--> statement-breakpoint

--
-- Name: access_review_event; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "access_review_event" (
	"id" bigint NOT NULL,
	"campaign_id" uuid NOT NULL,
	"item_id" uuid,
	"kind" text NOT NULL,
	"actor_user_id" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_review_event_kind_check" CHECK ((kind = ANY (ARRAY['campaign-created'::text, 'campaign-started'::text, 'decision-recorded'::text, 'applied'::text, 'apply-failed'::text, 'completed'::text, 'cancelled'::text, 'recurred'::text])))
);

--> statement-breakpoint

--
-- Name: access_review_item; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "access_review_item" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"subject_user_id" text NOT NULL,
	"subject_label" text NOT NULL,
	"grant_kind" text NOT NULL,
	"grant_ref" jsonb NOT NULL,
	"grant_snapshot" jsonb NOT NULL,
	"grant_key" text NOT NULL,
	"decision" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"note" text,
	"applied_at" timestamp with time zone,
	"apply_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_review_item_decision_check" CHECK (((decision IS NULL) OR (decision = ANY (ARRAY['keep'::text, 'revoke'::text, 'flag'::text])))),
	CONSTRAINT "access_review_item_grant_kind_check" CHECK ((grant_kind = ANY (ARRAY['organization_member'::text, 'role_grant'::text])))
);

--> statement-breakpoint

--
-- Name: access_review_event_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "access_review_event_id_seq" OWNED BY "access_review_event"."id";

--> statement-breakpoint

--
-- Name: access_review_event id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "access_review_event" ALTER COLUMN "id" SET DEFAULT nextval('public.access_review_event_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: access_review_campaign access_review_campaign_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "access_review_campaign"
    ADD CONSTRAINT "access_review_campaign_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: access_review_event access_review_event_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "access_review_event"
    ADD CONSTRAINT "access_review_event_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: access_review_item access_review_item_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "access_review_item"
    ADD CONSTRAINT "access_review_item_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: access_review_campaign_org_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "access_review_campaign_org_created_idx" ON access_review_campaign USING btree (organization_id, created_at);

--> statement-breakpoint

--
-- Name: access_review_campaign_org_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "access_review_campaign_org_status_idx" ON access_review_campaign USING btree (organization_id, status);

--> statement-breakpoint

--
-- Name: access_review_campaign_previous_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "access_review_campaign_previous_uidx" ON access_review_campaign USING btree (previous_campaign_id) WHERE (previous_campaign_id IS NOT NULL);

--> statement-breakpoint

--
-- Name: access_review_campaign_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "access_review_campaign_project_idx" ON access_review_campaign USING btree (project_id);

--> statement-breakpoint

--
-- Name: access_review_event_campaign_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "access_review_event_campaign_idx" ON access_review_event USING btree (campaign_id, id);

--> statement-breakpoint

--
-- Name: access_review_item_campaign_grant_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "access_review_item_campaign_grant_uidx" ON access_review_item USING btree (campaign_id, grant_key);

--> statement-breakpoint

--
-- Name: access_review_item_campaign_subject_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "access_review_item_campaign_subject_idx" ON access_review_item USING btree (campaign_id, subject_label, grant_key);

--> statement-breakpoint

--
-- Name: attention_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "attention_items" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text,
	"condition_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"kind" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"project_id" text,
	"service_id" text,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"href" text NOT NULL,
	"owner_capability" text NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen_at" timestamp with time zone,
	"snoozed_until" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attention_items_severity_check" CHECK ((severity = ANY (ARRAY['blocking'::text, 'action'::text]))),
	CONSTRAINT "attention_items_shared_state_check" CHECK (((user_id IS NOT NULL) OR ((seen_at IS NULL) AND (snoozed_until IS NULL) AND (dismissed_at IS NULL))))
);

--> statement-breakpoint

--
-- Name: attention_items attention_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "attention_items"
    ADD CONSTRAINT "attention_items_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: attention_items_open_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "attention_items_open_idx" ON attention_items USING btree (severity, last_seen_at) WHERE ((user_id IS NULL) AND (resolved_at IS NULL));

--> statement-breakpoint

--
-- Name: attention_items_shared_fingerprint_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "attention_items_shared_fingerprint_uidx" ON attention_items USING btree (fingerprint) WHERE (user_id IS NULL);

--> statement-breakpoint

--
-- Name: attention_items_source_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "attention_items_source_idx" ON attention_items USING btree (source_type, source_id) WHERE ((user_id IS NULL) AND (resolved_at IS NULL));

--> statement-breakpoint

--
-- Name: attention_items_user_fingerprint_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "attention_items_user_fingerprint_uidx" ON attention_items USING btree (user_id, fingerprint) WHERE (user_id IS NOT NULL);

--> statement-breakpoint

--
-- Name: attention_items_user_state_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "attention_items_user_state_idx" ON attention_items USING btree (user_id, snoozed_until, dismissed_at) WHERE (user_id IS NOT NULL);

--> statement-breakpoint

--
-- Name: ai_runtime_control; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ai_runtime_control" (
	"id" text DEFAULT 'global'::text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"reason" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: ai_suggestions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ai_suggestions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"input_kind" text NOT NULL,
	"input_ref" jsonb NOT NULL,
	"input_hash" text NOT NULL,
	"actor_id" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"refusal_code" text,
	"suggestion" text,
	"evidence" jsonb,
	"prompt_chars" integer NOT NULL,
	"redaction_count" integer DEFAULT 0 NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"prompt_hash" text,
	"prompt_tokens" integer,
	"completion_tokens" integer,
	"latency_ms" integer NOT NULL,
	"cost_usd" numeric(14,6),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_suggestions_status_check" CHECK ((status = ANY (ARRAY['succeeded'::text, 'refused'::text, 'failed'::text])))
);

--> statement-breakpoint

--
-- Name: ai_usage_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ai_usage_events" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"suggestion_id" uuid,
	"actor_id" text NOT NULL,
	"kind" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" numeric(14,6),
	"latency_ms" integer NOT NULL,
	"outcome" text NOT NULL,
	"refusal_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_usage_events_outcome_check" CHECK ((outcome = ANY (ARRAY['succeeded'::text, 'refused'::text, 'failed'::text])))
);

--> statement-breakpoint

--
-- Name: ai_runtime_control ai_runtime_control_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ai_runtime_control"
    ADD CONSTRAINT "ai_runtime_control_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: ai_suggestions ai_suggestions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ai_suggestions"
    ADD CONSTRAINT "ai_suggestions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: ai_usage_events ai_usage_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ai_usage_events"
    ADD CONSTRAINT "ai_usage_events_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: ai_suggestions_actor_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ai_suggestions_actor_created_idx" ON ai_suggestions USING btree (actor_id, created_at);

--> statement-breakpoint

--
-- Name: ai_suggestions_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ai_suggestions_created_idx" ON ai_suggestions USING btree (created_at);

--> statement-breakpoint

--
-- Name: ai_suggestions_kind_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ai_suggestions_kind_hash_idx" ON ai_suggestions USING btree (input_kind, input_hash);

--> statement-breakpoint

--
-- Name: ai_usage_events_actor_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ai_usage_events_actor_created_idx" ON ai_usage_events USING btree (actor_id, created_at);

--> statement-breakpoint

--
-- Name: ai_usage_events_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ai_usage_events_created_idx" ON ai_usage_events USING btree (created_at);

--> statement-breakpoint

--
-- Name: ai_usage_events_suggestion_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ai_usage_events_suggestion_idx" ON ai_usage_events USING btree (suggestion_id);

--> statement-breakpoint

--
-- Name: notification_route_acks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_route_acks" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"route_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"resource_key" text NOT NULL,
	"escalation_policy_id" uuid,
	"due_at" timestamp with time zone NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" text,
	"state" text DEFAULT 'pending'::text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "notification_route_acks_state_check" CHECK ((state = ANY (ARRAY['pending'::text, 'acknowledged'::text, 'cancelled'::text])))
);

--> statement-breakpoint

--
-- Name: notification_route_alert_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_route_alert_rules" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"route_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"alert_rule_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: notification_route_digests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_route_digests" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"route_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"delivery_event_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"resource_key" text NOT NULL,
	"project_id" uuid,
	"link" text,
	"channel_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending'::text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "notification_route_digests_attempts_check" CHECK ((attempts >= 0)),
	CONSTRAINT "notification_route_digests_channel_ids_array_check" CHECK ((jsonb_typeof(channel_ids) = 'array'::text)),
	CONSTRAINT "notification_route_digests_severity_check" CHECK ((severity = ANY (ARRAY['critical'::text, 'warning'::text, 'info'::text, 'resolved'::text]))),
	CONSTRAINT "notification_route_digests_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'flushed'::text, 'failed'::text, 'not_configured'::text, 'suppressed'::text])))
);

--> statement-breakpoint

--
-- Name: notification_routes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "notification_routes" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"scope" text NOT NULL,
	"project_id" uuid,
	"service_id" uuid,
	"environment_id" uuid,
	"event_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"severities" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"channel_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cooldown_seconds" integer DEFAULT 900 NOT NULL,
	"escalation_policy_id" uuid,
	"acknowledge_within_minutes" integer DEFAULT 0 NOT NULL,
	"digest_window_minutes" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "notification_routes_ack_deadline_check" CHECK ((acknowledge_within_minutes >= 0)),
	CONSTRAINT "notification_routes_channel_ids_array_check" CHECK ((jsonb_typeof(channel_ids) = 'array'::text)),
	CONSTRAINT "notification_routes_cooldown_check" CHECK ((cooldown_seconds >= 0)),
	CONSTRAINT "notification_routes_digest_window_check" CHECK ((digest_window_minutes >= 0)),
	CONSTRAINT "notification_routes_event_types_array_check" CHECK ((jsonb_typeof(event_types) = 'array'::text)),
	CONSTRAINT "notification_routes_scope_check" CHECK ((scope = ANY (ARRAY['platform'::text, 'project'::text, 'service'::text, 'environment'::text]))),
	CONSTRAINT "notification_routes_severities_array_check" CHECK ((jsonb_typeof(severities) = 'array'::text)),
	CONSTRAINT "notification_routes_severities_values_check" CHECK ((severities <@ '["critical", "warning", "info", "resolved"]'::jsonb)),
	CONSTRAINT "notification_routes_target_check" CHECK ((((scope = 'platform'::text) AND (project_id IS NULL) AND (service_id IS NULL) AND (environment_id IS NULL)) OR ((scope = 'project'::text) AND (project_id IS NOT NULL) AND (service_id IS NULL)) OR ((scope = 'service'::text) AND (service_id IS NOT NULL) AND (project_id IS NULL)) OR ((scope = 'environment'::text) AND (environment_id IS NOT NULL) AND (project_id IS NULL) AND (service_id IS NULL))))
);

--> statement-breakpoint

--
-- Name: notification_route_acks notification_route_acks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_route_acks"
    ADD CONSTRAINT "notification_route_acks_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_route_alert_rules notification_route_alert_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_route_alert_rules"
    ADD CONSTRAINT "notification_route_alert_rules_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_route_digests notification_route_digests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_route_digests"
    ADD CONSTRAINT "notification_route_digests_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_routes notification_routes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "notification_routes"
    ADD CONSTRAINT "notification_routes_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: notification_route_acks_resource_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_route_acks_resource_idx" ON notification_route_acks USING btree (resource_key);

--> statement-breakpoint

--
-- Name: notification_route_acks_route_event_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "notification_route_acks_route_event_key" ON notification_route_acks USING btree (route_id, event_id);

--> statement-breakpoint

--
-- Name: notification_route_acks_route_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_route_acks_route_idx" ON notification_route_acks USING btree (route_id);

--> statement-breakpoint

--
-- Name: notification_route_acks_state_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_route_acks_state_due_idx" ON notification_route_acks USING btree (state, due_at);

--> statement-breakpoint

--
-- Name: notification_route_alert_rules_route_event_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "notification_route_alert_rules_route_event_key" ON notification_route_alert_rules USING btree (route_id, event_type);

--> statement-breakpoint

--
-- Name: notification_route_alert_rules_rule_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_route_alert_rules_rule_idx" ON notification_route_alert_rules USING btree (alert_rule_id);

--> statement-breakpoint

--
-- Name: notification_route_digests_route_event_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "notification_route_digests_route_event_key" ON notification_route_digests USING btree (route_id, event_id);

--> statement-breakpoint

--
-- Name: notification_route_digests_route_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_route_digests_route_idx" ON notification_route_digests USING btree (route_id);

--> statement-breakpoint

--
-- Name: notification_route_digests_status_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_route_digests_status_due_idx" ON notification_route_digests USING btree (status, due_at);

--> statement-breakpoint

--
-- Name: notification_routes_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_routes_enabled_idx" ON notification_routes USING btree (enabled);

--> statement-breakpoint

--
-- Name: notification_routes_escalation_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_routes_escalation_idx" ON notification_routes USING btree (escalation_policy_id);

--> statement-breakpoint

--
-- Name: notification_routes_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "notification_routes_scope_idx" ON notification_routes USING btree (scope, project_id, service_id);

--> statement-breakpoint

--
-- Name: alert_rule_escalation_bindings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "alert_rule_escalation_bindings" (
	"rule_id" uuid NOT NULL,
	"escalation_policy_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: alert_rule_escalation_bindings alert_rule_escalation_bindings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "alert_rule_escalation_bindings"
    ADD CONSTRAINT "alert_rule_escalation_bindings_pkey" PRIMARY KEY (rule_id);

--> statement-breakpoint

--
-- Name: alert_rule_escalation_bindings_policy_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "alert_rule_escalation_bindings_policy_idx" ON alert_rule_escalation_bindings USING btree (escalation_policy_id);

--> statement-breakpoint

--
-- Name: chatops_connections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "chatops_connections" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"scope" text DEFAULT 'platform'::text NOT NULL,
	"project_id" uuid,
	"provider" text NOT NULL,
	"name" text NOT NULL,
	"workspace_id" text NOT NULL,
	"signing_secret" text,
	"bot_token" text,
	"public_key" text,
	"app_id" text,
	"status" text DEFAULT 'not_configured'::text NOT NULL,
	"capabilities" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"user_mappings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"last_verified_at" timestamp with time zone,
	"created_by" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chatops_connections_provider_check" CHECK ((provider = ANY (ARRAY['slack'::text, 'discord'::text, 'teams'::text]))),
	CONSTRAINT "chatops_connections_row_version_check" CHECK ((row_version >= 1)),
	CONSTRAINT "chatops_connections_scope_check" CHECK ((scope = ANY (ARRAY['platform'::text, 'project'::text]))),
	CONSTRAINT "chatops_connections_status_check" CHECK ((status = ANY (ARRAY['not_configured'::text, 'unauthorized'::text, 'connected'::text, 'error'::text, 'disabled'::text])))
);

--> statement-breakpoint

--
-- Name: chatops_invocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "chatops_invocations" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"provider_event_id" text NOT NULL,
	"command" text NOT NULL,
	"external_user_id" text,
	"channel_id" text,
	"status" text NOT NULL,
	"result_summary" text,
	"error" text,
	"payload" jsonb,
	"invoked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chatops_invocations_status_check" CHECK ((status = ANY (ARRAY['received'::text, 'authorized'::text, 'running'::text, 'succeeded'::text, 'failed'::text, 'refused'::text, 'not_configured'::text, 'unauthorized'::text])))
);

--> statement-breakpoint

--
-- Name: chatops_connections chatops_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "chatops_connections"
    ADD CONSTRAINT "chatops_connections_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: chatops_invocations chatops_invocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "chatops_invocations"
    ADD CONSTRAINT "chatops_invocations_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: chatops_connections_org_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "chatops_connections_org_idx" ON chatops_connections USING btree (organization_id);

--> statement-breakpoint

--
-- Name: chatops_connections_org_provider_workspace_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "chatops_connections_org_provider_workspace_uidx" ON chatops_connections USING btree (organization_id, provider, workspace_id);

--> statement-breakpoint

--
-- Name: chatops_connections_provider_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "chatops_connections_provider_idx" ON chatops_connections USING btree (provider);

--> statement-breakpoint

--
-- Name: chatops_invocations_connection_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "chatops_invocations_connection_created_idx" ON chatops_invocations USING btree (connection_id, created_at DESC);

--> statement-breakpoint

--
-- Name: chatops_invocations_connection_event_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "chatops_invocations_connection_event_uidx" ON chatops_invocations USING btree (connection_id, provider_event_id);

--> statement-breakpoint

--
-- Name: chatops_invocations_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "chatops_invocations_status_created_idx" ON chatops_invocations USING btree (status, created_at);

--> statement-breakpoint

--
-- Name: alert_evaluator_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "alert_evaluator_state" (
	"id" text DEFAULT 'default'::text NOT NULL,
	"last_started_at" timestamp with time zone,
	"last_finished_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"evaluated_rules" integer DEFAULT 0 NOT NULL,
	"active_matches" integer DEFAULT 0 NOT NULL,
	"last_matches" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_evaluator_state_singleton_check" CHECK ((id = 'default'::text))
);

--> statement-breakpoint

--
-- Name: alert_rule_condition_states; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "alert_rule_condition_states" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid NOT NULL,
	"condition_id" uuid NOT NULL,
	"condition_since" timestamp with time zone NOT NULL,
	"last_value" double precision,
	"last_seen_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: alert_rule_conditions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "alert_rule_conditions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"kind" text DEFAULT 'metric'::text NOT NULL,
	"metric" text NOT NULL,
	"comparator" text NOT NULL,
	"threshold" double precision NOT NULL,
	"duration_seconds" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_rule_conditions_comparator_check" CHECK ((comparator = ANY (ARRAY['gt'::text, 'gte'::text, 'lt'::text, 'lte'::text, 'eq'::text, 'neq'::text]))),
	CONSTRAINT "alert_rule_conditions_kind_check" CHECK ((kind = ANY (ARRAY['metric'::text, 'health'::text, 'slo'::text])))
);

--> statement-breakpoint

--
-- Name: alert_evaluator_state alert_evaluator_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "alert_evaluator_state"
    ADD CONSTRAINT "alert_evaluator_state_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: alert_rule_condition_states alert_rule_condition_states_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "alert_rule_condition_states"
    ADD CONSTRAINT "alert_rule_condition_states_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: alert_rule_conditions alert_rule_conditions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "alert_rule_conditions"
    ADD CONSTRAINT "alert_rule_conditions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: alert_rule_condition_states_rule_condition_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "alert_rule_condition_states_rule_condition_uniq" ON alert_rule_condition_states USING btree (rule_id, condition_id);

--> statement-breakpoint

--
-- Name: alert_rule_condition_states_rule_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "alert_rule_condition_states_rule_idx" ON alert_rule_condition_states USING btree (rule_id);

--> statement-breakpoint

--
-- Name: alert_rule_conditions_rule_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "alert_rule_conditions_rule_idx" ON alert_rule_conditions USING btree (rule_id);

--> statement-breakpoint

--
-- Name: alert_rule_conditions_rule_position_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "alert_rule_conditions_rule_position_key" ON alert_rule_conditions USING btree (rule_id, "position");

--> statement-breakpoint

--
-- Name: status_page_components; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "status_page_components" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"status_page_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"display_name" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_shown" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: status_page_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "status_page_deliveries" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"subscriber_id" uuid NOT NULL,
	"incident_update_id" uuid,
	"attempt" integer DEFAULT 1 NOT NULL,
	"response_status" integer,
	"error" text,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: status_page_incident_updates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "status_page_incident_updates" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"status_page_id" uuid NOT NULL,
	"incident_id" uuid,
	"incident_key" text NOT NULL,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"author_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_page_incident_updates_kind_check" CHECK ((kind = ANY (ARRAY['investigating'::text, 'identified'::text, 'monitoring'::text, 'resolved'::text, 'note'::text])))
);

--> statement-breakpoint

--
-- Name: status_page_incidents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "status_page_incidents" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"status_page_id" uuid NOT NULL,
	"incident_key" text NOT NULL,
	"title" text NOT NULL,
	"status" text NOT NULL,
	"severity" text DEFAULT 'action'::text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_by" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_page_incidents_row_version_check" CHECK ((row_version >= 1)),
	CONSTRAINT "status_page_incidents_severity_check" CHECK ((severity = ANY (ARRAY['blocking'::text, 'action'::text]))),
	CONSTRAINT "status_page_incidents_status_check" CHECK ((status = ANY (ARRAY['investigating'::text, 'identified'::text, 'monitoring'::text, 'resolved'::text])))
);

--> statement-breakpoint

--
-- Name: status_page_subscribers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "status_page_subscribers" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"status_page_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"address" text NOT NULL,
	"status" text DEFAULT 'pending'::text NOT NULL,
	"confirm_token_hash" text NOT NULL,
	"unsubscribe_token_hash" text NOT NULL,
	"confirm_expires_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	"unsubscribed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_page_subscribers_channel_check" CHECK ((channel = ANY (ARRAY['email'::text, 'webhook'::text]))),
	CONSTRAINT "status_page_subscribers_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'unsubscribed'::text])))
);

--> statement-breakpoint

--
-- Name: status_pages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "status_pages" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"root_group_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title" text DEFAULT ''::text NOT NULL,
	"message" text DEFAULT ''::text NOT NULL,
	"description" text DEFAULT ''::text NOT NULL,
	"is_enabled" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_pages_row_version_check" CHECK ((row_version >= 1)),
	CONSTRAINT "status_pages_slug_check" CHECK (((slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'::text) AND (char_length(slug) <= 63)))
);

--> statement-breakpoint

--
-- Name: status_page_components status_page_components_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "status_page_components"
    ADD CONSTRAINT "status_page_components_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: status_page_deliveries status_page_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "status_page_deliveries"
    ADD CONSTRAINT "status_page_deliveries_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: status_page_incident_updates status_page_incident_updates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "status_page_incident_updates"
    ADD CONSTRAINT "status_page_incident_updates_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: status_page_incidents status_page_incidents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "status_page_incidents"
    ADD CONSTRAINT "status_page_incidents_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: status_page_subscribers status_page_subscribers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "status_page_subscribers"
    ADD CONSTRAINT "status_page_subscribers_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: status_pages status_pages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "status_pages"
    ADD CONSTRAINT "status_pages_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: status_page_components_page_service_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "status_page_components_page_service_uidx" ON status_page_components USING btree (status_page_id, service_id);

--> statement-breakpoint

--
-- Name: status_page_components_page_sort_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "status_page_components_page_sort_idx" ON status_page_components USING btree (status_page_id, sort_order);

--> statement-breakpoint

--
-- Name: status_page_deliveries_subscriber_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "status_page_deliveries_subscriber_created_idx" ON status_page_deliveries USING btree (subscriber_id, created_at DESC);

--> statement-breakpoint

--
-- Name: status_page_incident_updates_key_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "status_page_incident_updates_key_created_idx" ON status_page_incident_updates USING btree (incident_key, created_at);

--> statement-breakpoint

--
-- Name: status_page_incident_updates_page_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "status_page_incident_updates_page_created_idx" ON status_page_incident_updates USING btree (status_page_id, created_at DESC);

--> statement-breakpoint

--
-- Name: status_page_incidents_incident_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "status_page_incidents_incident_key_idx" ON status_page_incidents USING btree (incident_key);

--> statement-breakpoint

--
-- Name: status_page_incidents_page_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "status_page_incidents_page_status_idx" ON status_page_incidents USING btree (status_page_id, status);

--> statement-breakpoint

--
-- Name: status_page_subscribers_confirm_token_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "status_page_subscribers_confirm_token_idx" ON status_page_subscribers USING btree (confirm_token_hash);

--> statement-breakpoint

--
-- Name: status_page_subscribers_page_channel_address_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "status_page_subscribers_page_channel_address_uidx" ON status_page_subscribers USING btree (status_page_id, channel, address);

--> statement-breakpoint

--
-- Name: status_page_subscribers_page_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "status_page_subscribers_page_status_idx" ON status_page_subscribers USING btree (status_page_id, status);

--> statement-breakpoint

--
-- Name: status_page_subscribers_unsubscribe_token_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "status_page_subscribers_unsubscribe_token_uidx" ON status_page_subscribers USING btree (unsubscribe_token_hash);

--> statement-breakpoint

--
-- Name: status_pages_org_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "status_pages_org_idx" ON status_pages USING btree (organization_id);

--> statement-breakpoint

--
-- Name: status_pages_org_slug_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "status_pages_org_slug_uidx" ON status_pages USING btree (organization_id, slug);

--> statement-breakpoint

--
-- Name: status_pages_root_group_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "status_pages_root_group_uidx" ON status_pages USING btree (root_group_id);

--> statement-breakpoint

--
-- Name: metric_rollups_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "metric_rollups_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: metric_samples_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "metric_samples_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: metric_ingest_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "metric_ingest_state" (
	"id" text DEFAULT 'default'::text NOT NULL,
	"last_started_at" timestamp with time zone,
	"last_finished_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"sampled_containers" integer DEFAULT 0 NOT NULL,
	"written_samples" integer DEFAULT 0 NOT NULL,
	"lease_owner" text,
	"lease_expires_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: metric_rollups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "metric_rollups" (
	"id" bigint NOT NULL,
	"series_key" text NOT NULL,
	"source" text NOT NULL,
	"service_id" uuid,
	"metric" text NOT NULL,
	"kind" text NOT NULL,
	"bucket_seconds" integer NOT NULL,
	"bucket_start" timestamp with time zone NOT NULL,
	"min_value" double precision NOT NULL,
	"max_value" double precision NOT NULL,
	"avg_value" double precision NOT NULL,
	"sum_value" double precision NOT NULL,
	"samples" integer NOT NULL,
	"labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "metric_rollups_bucket_seconds_check" CHECK ((bucket_seconds > 0)),
	CONSTRAINT "metric_rollups_kind_check" CHECK ((kind = ANY (ARRAY['gauge'::text, 'counter'::text]))),
	CONSTRAINT "metric_rollups_source_check" CHECK ((source = ANY (ARRAY['docker'::text, 'system'::text, 'service'::text])))
);

--> statement-breakpoint

--
-- Name: metric_samples; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "metric_samples" (
	"id" bigint NOT NULL,
	"series_key" text NOT NULL,
	"source" text NOT NULL,
	"service_id" uuid,
	"metric" text NOT NULL,
	"kind" text NOT NULL,
	"value" double precision NOT NULL,
	"labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metric_samples_kind_check" CHECK ((kind = ANY (ARRAY['gauge'::text, 'counter'::text]))),
	CONSTRAINT "metric_samples_source_check" CHECK ((source = ANY (ARRAY['docker'::text, 'system'::text, 'service'::text])))
);

--> statement-breakpoint

--
-- Name: observability_dashboard_panels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "observability_dashboard_panels" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"dashboard_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"metric" text NOT NULL,
	"service_id" uuid,
	"aggregation" text DEFAULT 'avg'::text NOT NULL,
	"step_seconds" integer,
	"position" integer DEFAULT 0 NOT NULL,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "observability_dashboard_panels_aggregation_check" CHECK ((aggregation = ANY (ARRAY['avg'::text, 'min'::text, 'max'::text, 'sum'::text]))),
	CONSTRAINT "observability_dashboard_panels_kind_check" CHECK ((kind = ANY (ARRAY['line'::text, 'stat'::text, 'table'::text]))),
	CONSTRAINT "observability_dashboard_panels_step_seconds_check" CHECK ((step_seconds > 0))
);

--> statement-breakpoint

--
-- Name: observability_dashboards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "observability_dashboards" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"time_range_seconds" integer DEFAULT 3600 NOT NULL,
	"step_seconds" integer DEFAULT 60 NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "observability_dashboards_step_seconds_check" CHECK ((step_seconds > 0)),
	CONSTRAINT "observability_dashboards_time_range_seconds_check" CHECK ((time_range_seconds > 0))
);

--> statement-breakpoint

--
-- Name: metric_rollups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "metric_rollups_id_seq" OWNED BY "metric_rollups"."id";

--> statement-breakpoint

--
-- Name: metric_samples_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "metric_samples_id_seq" OWNED BY "metric_samples"."id";

--> statement-breakpoint

--
-- Name: metric_rollups id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "metric_rollups" ALTER COLUMN "id" SET DEFAULT nextval('public.metric_rollups_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: metric_samples id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "metric_samples" ALTER COLUMN "id" SET DEFAULT nextval('public.metric_samples_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: metric_ingest_state metric_ingest_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "metric_ingest_state"
    ADD CONSTRAINT "metric_ingest_state_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: metric_rollups metric_rollups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "metric_rollups"
    ADD CONSTRAINT "metric_rollups_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: metric_samples metric_samples_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "metric_samples"
    ADD CONSTRAINT "metric_samples_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: observability_dashboard_panels observability_dashboard_panels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "observability_dashboard_panels"
    ADD CONSTRAINT "observability_dashboard_panels_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: observability_dashboards observability_dashboards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "observability_dashboards"
    ADD CONSTRAINT "observability_dashboards_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: metric_rollups_bucket_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "metric_rollups_bucket_idx" ON metric_rollups USING btree (bucket_start);

--> statement-breakpoint

--
-- Name: metric_rollups_metric_bucket_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "metric_rollups_metric_bucket_idx" ON metric_rollups USING btree (metric, bucket_seconds, bucket_start);

--> statement-breakpoint

--
-- Name: metric_rollups_series_bucket_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "metric_rollups_series_bucket_uniq" ON metric_rollups USING btree (series_key, bucket_seconds, bucket_start);

--> statement-breakpoint

--
-- Name: metric_samples_metric_observed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "metric_samples_metric_observed_idx" ON metric_samples USING btree (metric, observed_at);

--> statement-breakpoint

--
-- Name: metric_samples_observed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "metric_samples_observed_idx" ON metric_samples USING btree (observed_at);

--> statement-breakpoint

--
-- Name: metric_samples_series_observed_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "metric_samples_series_observed_uniq" ON metric_samples USING btree (series_key, observed_at);

--> statement-breakpoint

--
-- Name: metric_samples_service_observed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "metric_samples_service_observed_idx" ON metric_samples USING btree (service_id, observed_at);

--> statement-breakpoint

--
-- Name: observability_dashboard_panels_dashboard_position_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "observability_dashboard_panels_dashboard_position_idx" ON observability_dashboard_panels USING btree (dashboard_id, "position");

--> statement-breakpoint

--
-- Name: observability_dashboards_default_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "observability_dashboards_default_key" ON observability_dashboards USING btree (is_default) WHERE (is_default = true);

--> statement-breakpoint

--
-- Name: billing_invoice_event_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "billing_invoice_event_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--> statement-breakpoint

--
-- Name: billing_dunning_attempt; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "billing_dunning_attempt" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"attempt_number" integer NOT NULL,
	"status" text NOT NULL,
	"scheduled_for" timestamp with time zone,
	"attempted_at" timestamp with time zone,
	"next_retry_at" timestamp with time zone,
	"error" text,
	"provider_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_dunning_attempt_number_check" CHECK ((attempt_number > 0)),
	CONSTRAINT "billing_dunning_attempt_status_check" CHECK ((status = ANY (ARRAY['scheduled'::text, 'attempted'::text, 'succeeded'::text, 'failed'::text, 'skipped'::text])))
);

--> statement-breakpoint

--
-- Name: billing_invoice; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "billing_invoice" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"billing_account_id" uuid NOT NULL,
	"number" text NOT NULL,
	"status" text DEFAULT 'draft'::text NOT NULL,
	"currency" text NOT NULL,
	"subtotal_minor" bigint DEFAULT 0 NOT NULL,
	"tax_minor" bigint DEFAULT 0 NOT NULL,
	"total_minor" bigint DEFAULT 0 NOT NULL,
	"amount_paid_minor" bigint DEFAULT 0 NOT NULL,
	"amount_due_minor" bigint DEFAULT 0 NOT NULL,
	"tax_rate_bps" integer DEFAULT 0 NOT NULL,
	"tax_behavior" text DEFAULT 'exclusive'::text NOT NULL,
	"tax_reverse_charge" boolean DEFAULT false NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"issued_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"provider" text DEFAULT 'manual'::text NOT NULL,
	"provider_invoice_id" text,
	"price_sheet_id" uuid,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_invoice_amount_due_minor_check" CHECK ((amount_due_minor >= 0)),
	CONSTRAINT "billing_invoice_amount_paid_minor_check" CHECK ((amount_paid_minor >= 0)),
	CONSTRAINT "billing_invoice_currency_check" CHECK ((currency ~ '^[a-z]{3}$'::text)),
	CONSTRAINT "billing_invoice_paid_identity_check" CHECK (((amount_paid_minor <= total_minor) AND (amount_due_minor = (total_minor - amount_paid_minor)))),
	CONSTRAINT "billing_invoice_period_check" CHECK ((period_end > period_start)),
	CONSTRAINT "billing_invoice_provider_check" CHECK ((provider = ANY (ARRAY['manual'::text, 'stripe'::text]))),
	CONSTRAINT "billing_invoice_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'open'::text, 'past_due'::text, 'paid'::text, 'void'::text, 'uncollectible'::text]))),
	CONSTRAINT "billing_invoice_subtotal_minor_check" CHECK ((subtotal_minor >= 0)),
	CONSTRAINT "billing_invoice_tax_behavior_check" CHECK ((tax_behavior = ANY (ARRAY['exclusive'::text, 'inclusive'::text]))),
	CONSTRAINT "billing_invoice_tax_minor_check" CHECK ((tax_minor >= 0)),
	CONSTRAINT "billing_invoice_tax_rate_bps_check" CHECK (((tax_rate_bps >= 0) AND (tax_rate_bps <= 10000))),
	CONSTRAINT "billing_invoice_total_identity_check" CHECK ((total_minor = (subtotal_minor + tax_minor))),
	CONSTRAINT "billing_invoice_total_minor_check" CHECK ((total_minor >= 0))
);

--> statement-breakpoint

--
-- Name: billing_invoice_event; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "billing_invoice_event" (
	"id" bigint NOT NULL,
	"invoice_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"actor" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_invoice_event_actor_check" CHECK ((actor = ANY (ARRAY['manual'::text, 'webhook'::text, 'system'::text])))
);

--> statement-breakpoint

--
-- Name: billing_invoice_line; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "billing_invoice_line" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"description" text NOT NULL,
	"metric" text,
	"quantity" numeric(30,6) DEFAULT 0 NOT NULL,
	"unit" text,
	"unit_size" bigint,
	"unit_price_minor" bigint,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"project_id" uuid,
	"environment" text,
	"cost_centre_id" uuid,
	"price_sheet_id" uuid,
	"price_sheet_rate_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_invoice_line_amount_check" CHECK ((amount_minor >= 0)),
	CONSTRAINT "billing_invoice_line_currency_check" CHECK ((currency ~ '^[a-z]{3}$'::text)),
	CONSTRAINT "billing_invoice_line_kind_check" CHECK ((kind = ANY (ARRAY['usage'::text, 'subscription'::text, 'adjustment'::text, 'tax'::text]))),
	CONSTRAINT "billing_invoice_line_metric_check" CHECK (((metric IS NULL) OR (metric = ANY (ARRAY['cpu_core_seconds'::text, 'memory_byte_seconds'::text, 'egress_bytes'::text, 'storage_byte_seconds'::text])))),
	CONSTRAINT "billing_invoice_line_quantity_check" CHECK ((quantity >= (0)::numeric)),
	CONSTRAINT "billing_invoice_line_unit_price_check" CHECK (((unit_price_minor IS NULL) OR (unit_price_minor >= 0))),
	CONSTRAINT "billing_invoice_line_unit_size_check" CHECK (((unit_size IS NULL) OR (unit_size > 0)))
);

--> statement-breakpoint

--
-- Name: billing_invoice_event_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "billing_invoice_event_id_seq" OWNED BY "billing_invoice_event"."id";

--> statement-breakpoint

--
-- Name: billing_invoice_event id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "billing_invoice_event" ALTER COLUMN "id" SET DEFAULT nextval('public.billing_invoice_event_id_seq'::regclass);

--> statement-breakpoint

--
-- Name: billing_dunning_attempt billing_dunning_attempt_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "billing_dunning_attempt"
    ADD CONSTRAINT "billing_dunning_attempt_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: billing_invoice billing_invoice_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "billing_invoice"
    ADD CONSTRAINT "billing_invoice_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: billing_invoice_event billing_invoice_event_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "billing_invoice_event"
    ADD CONSTRAINT "billing_invoice_event_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: billing_invoice_line billing_invoice_line_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "billing_invoice_line"
    ADD CONSTRAINT "billing_invoice_line_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: billing_dunning_attempt_invoice_attempt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "billing_dunning_attempt_invoice_attempt_idx" ON billing_dunning_attempt USING btree (invoice_id, attempt_number);

--> statement-breakpoint

--
-- Name: billing_dunning_attempt_invoice_attempt_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_dunning_attempt_invoice_attempt_key" ON billing_dunning_attempt USING btree (invoice_id, attempt_number);

--> statement-breakpoint

--
-- Name: billing_invoice_account_period_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_invoice_account_period_key" ON billing_invoice USING btree (billing_account_id, period_start, period_end) WHERE (status <> 'void'::text);

--> statement-breakpoint

--
-- Name: billing_invoice_account_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "billing_invoice_account_status_idx" ON billing_invoice USING btree (billing_account_id, status);

--> statement-breakpoint

--
-- Name: billing_invoice_event_invoice_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "billing_invoice_event_invoice_id_idx" ON billing_invoice_event USING btree (invoice_id, id);

--> statement-breakpoint

--
-- Name: billing_invoice_line_invoice_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "billing_invoice_line_invoice_idx" ON billing_invoice_line USING btree (invoice_id);

--> statement-breakpoint

--
-- Name: billing_invoice_number_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_invoice_number_key" ON billing_invoice USING btree (number);

--> statement-breakpoint

--
-- Name: billing_invoice_org_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "billing_invoice_org_created_idx" ON billing_invoice USING btree (organization_id, created_at);

--> statement-breakpoint

--
-- Name: billing_invoice_provider_invoice_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_invoice_provider_invoice_key" ON billing_invoice USING btree (provider, provider_invoice_id) WHERE (provider_invoice_id IS NOT NULL);

--> statement-breakpoint

--
-- Name: billing_account; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "billing_account" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"display_name" text NOT NULL,
	"billing_email" text,
	"currency" text DEFAULT 'usd'::text NOT NULL,
	"status" text DEFAULT 'active'::text NOT NULL,
	"provider" text DEFAULT 'manual'::text NOT NULL,
	"provider_customer_id" text,
	"tax_id" text,
	"tax_rate_bps" integer DEFAULT 0 NOT NULL,
	"tax_exempt" boolean DEFAULT false NOT NULL,
	"address" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_account_currency_check" CHECK ((currency ~ '^[a-z]{3}$'::text)),
	CONSTRAINT "billing_account_provider_check" CHECK ((provider = ANY (ARRAY['manual'::text, 'stripe'::text]))),
	CONSTRAINT "billing_account_status_check" CHECK ((status = ANY (ARRAY['active'::text, 'suspended'::text, 'closed'::text]))),
	CONSTRAINT "billing_account_tax_rate_bps_check" CHECK (((tax_rate_bps >= 0) AND (tax_rate_bps <= 10000)))
);

--> statement-breakpoint

--
-- Name: billing_checkout_session; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "billing_checkout_session" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"billing_account_id" uuid NOT NULL,
	"organization_id" text NOT NULL,
	"plan_id" text NOT NULL,
	"provider" text NOT NULL,
	"provider_session_id" text,
	"status" text DEFAULT 'open'::text NOT NULL,
	"url" text,
	"amount_minor" bigint,
	"currency" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"expires_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_checkout_session_currency_check" CHECK ((currency ~ '^[a-z]{3}$'::text)),
	CONSTRAINT "billing_checkout_session_provider_check" CHECK ((provider = ANY (ARRAY['manual'::text, 'stripe'::text]))),
	CONSTRAINT "billing_checkout_session_status_check" CHECK ((status = ANY (ARRAY['open'::text, 'completed'::text, 'expired'::text, 'canceled'::text, 'failed'::text])))
);

--> statement-breakpoint

--
-- Name: billing_payment_method; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "billing_payment_method" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"billing_account_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_payment_method_id" text,
	"type" text NOT NULL,
	"brand" text,
	"last4" text,
	"exp_month" integer,
	"exp_year" integer,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_payment_method_exp_month_check" CHECK (((exp_month IS NULL) OR ((exp_month >= 1) AND (exp_month <= 12)))),
	CONSTRAINT "billing_payment_method_last4_check" CHECK (((last4 IS NULL) OR (last4 ~ '^[0-9]{4}$'::text))),
	CONSTRAINT "billing_payment_method_provider_check" CHECK ((provider = ANY (ARRAY['manual'::text, 'stripe'::text]))),
	CONSTRAINT "billing_payment_method_type_check" CHECK ((type = ANY (ARRAY['card'::text, 'bank_transfer'::text, 'manual'::text])))
);

--> statement-breakpoint

--
-- Name: billing_subscription; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "billing_subscription" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"billing_account_id" uuid NOT NULL,
	"organization_id" text NOT NULL,
	"plan_id" text NOT NULL,
	"status" text NOT NULL,
	"provider" text DEFAULT 'manual'::text NOT NULL,
	"provider_subscription_id" text,
	"quantity" integer DEFAULT 1 NOT NULL,
	"current_period_start" timestamp with time zone,
	"current_period_end" timestamp with time zone,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"canceled_at" timestamp with time zone,
	"trial_ends_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_subscription_provider_check" CHECK ((provider = ANY (ARRAY['manual'::text, 'stripe'::text]))),
	CONSTRAINT "billing_subscription_quantity_check" CHECK ((quantity > 0)),
	CONSTRAINT "billing_subscription_status_check" CHECK ((status = ANY (ARRAY['incomplete'::text, 'trialing'::text, 'active'::text, 'past_due'::text, 'unpaid'::text, 'paused'::text, 'canceled'::text])))
);

--> statement-breakpoint

--
-- Name: billing_webhook_event; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "billing_webhook_event" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"provider_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"signature_verified" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'received'::text NOT NULL,
	"error" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "billing_webhook_event_provider_check" CHECK ((provider = 'stripe'::text)),
	CONSTRAINT "billing_webhook_event_status_check" CHECK ((status = ANY (ARRAY['received'::text, 'processed'::text, 'ignored'::text, 'failed'::text])))
);

--> statement-breakpoint

--
-- Name: billing_account billing_account_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "billing_account"
    ADD CONSTRAINT "billing_account_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: billing_checkout_session billing_checkout_session_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "billing_checkout_session"
    ADD CONSTRAINT "billing_checkout_session_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: billing_payment_method billing_payment_method_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "billing_payment_method"
    ADD CONSTRAINT "billing_payment_method_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: billing_subscription billing_subscription_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "billing_subscription"
    ADD CONSTRAINT "billing_subscription_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: billing_webhook_event billing_webhook_event_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "billing_webhook_event"
    ADD CONSTRAINT "billing_webhook_event_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: billing_account_org_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_account_org_key" ON billing_account USING btree (organization_id);

--> statement-breakpoint

--
-- Name: billing_account_provider_customer_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_account_provider_customer_key" ON billing_account USING btree (provider, provider_customer_id) WHERE (provider_customer_id IS NOT NULL);

--> statement-breakpoint

--
-- Name: billing_checkout_session_account_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "billing_checkout_session_account_created_idx" ON billing_checkout_session USING btree (billing_account_id, created_at);

--> statement-breakpoint

--
-- Name: billing_checkout_session_org_idempotency_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_checkout_session_org_idempotency_key" ON billing_checkout_session USING btree (organization_id, idempotency_key);

--> statement-breakpoint

--
-- Name: billing_checkout_session_provider_session_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_checkout_session_provider_session_key" ON billing_checkout_session USING btree (provider, provider_session_id) WHERE (provider_session_id IS NOT NULL);

--> statement-breakpoint

--
-- Name: billing_payment_method_account_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "billing_payment_method_account_idx" ON billing_payment_method USING btree (billing_account_id);

--> statement-breakpoint

--
-- Name: billing_payment_method_provider_ref_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_payment_method_provider_ref_key" ON billing_payment_method USING btree (provider, provider_payment_method_id) WHERE (provider_payment_method_id IS NOT NULL);

--> statement-breakpoint

--
-- Name: billing_subscription_account_current_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_subscription_account_current_key" ON billing_subscription USING btree (billing_account_id) WHERE (status = ANY (ARRAY['incomplete'::text, 'trialing'::text, 'active'::text, 'past_due'::text, 'unpaid'::text, 'paused'::text]));

--> statement-breakpoint

--
-- Name: billing_subscription_org_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "billing_subscription_org_status_idx" ON billing_subscription USING btree (organization_id, status);

--> statement-breakpoint

--
-- Name: billing_subscription_provider_ref_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_subscription_provider_ref_key" ON billing_subscription USING btree (provider, provider_subscription_id) WHERE (provider_subscription_id IS NOT NULL);

--> statement-breakpoint

--
-- Name: billing_webhook_event_provider_event_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_webhook_event_provider_event_key" ON billing_webhook_event USING btree (provider, provider_event_id);

--> statement-breakpoint

--
-- Name: billing_webhook_event_provider_received_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "billing_webhook_event_provider_received_idx" ON billing_webhook_event USING btree (provider, received_at);

--> statement-breakpoint

--
-- Name: billing_plan_price; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "billing_plan_price" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" text NOT NULL,
	"currency" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"interval" text DEFAULT 'month'::text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_plan_price_amount_minor_check" CHECK ((amount_minor >= 0)),
	CONSTRAINT "billing_plan_price_currency_check" CHECK ((currency ~ '^[a-z]{3}$'::text)),
	CONSTRAINT "billing_plan_price_interval_check" CHECK (("interval" = ANY (ARRAY['month'::text, 'year'::text])))
);

--> statement-breakpoint

--
-- Name: budget; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "budget" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"scope" text NOT NULL,
	"project_id" uuid,
	"cost_centre_id" uuid,
	"environment" text,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"period" text DEFAULT 'monthly'::text NOT NULL,
	"thresholds" integer[] DEFAULT ARRAY[50, 80, 100] NOT NULL,
	"notify_emails" text[] DEFAULT '{}'::text[] NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_amount_minor_check" CHECK ((amount_minor >= 0)),
	CONSTRAINT "budget_currency_check" CHECK ((currency ~ '^[a-z]{3}$'::text)),
	CONSTRAINT "budget_period_check" CHECK ((period = ANY (ARRAY['monthly'::text, 'quarterly'::text, 'annual'::text]))),
	CONSTRAINT "budget_scope_check" CHECK ((scope = ANY (ARRAY['organization'::text, 'project'::text, 'cost_centre'::text]))),
	CONSTRAINT "budget_scope_subject_check" CHECK ((((scope = 'organization'::text) AND (project_id IS NULL) AND (cost_centre_id IS NULL)) OR ((scope = 'project'::text) AND (project_id IS NOT NULL) AND (cost_centre_id IS NULL)) OR ((scope = 'cost_centre'::text) AND (cost_centre_id IS NOT NULL) AND (project_id IS NULL))))
);

--> statement-breakpoint

--
-- Name: budget_alert; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "budget_alert" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"budget_id" uuid NOT NULL,
	"organization_id" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"threshold_percent" integer NOT NULL,
	"observed_amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'recorded'::text NOT NULL,
	"acknowledged_by" text,
	"acknowledged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "budget_alert_currency_check" CHECK ((currency ~ '^[a-z]{3}$'::text)),
	CONSTRAINT "budget_alert_observed_amount_minor_check" CHECK ((observed_amount_minor >= 0)),
	CONSTRAINT "budget_alert_status_check" CHECK ((status = ANY (ARRAY['recorded'::text, 'acknowledged'::text]))),
	CONSTRAINT "budget_alert_threshold_percent_check" CHECK (((threshold_percent >= 1) AND (threshold_percent <= 100)))
);

--> statement-breakpoint

--
-- Name: cost_centre; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cost_centre" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: cost_centre_assignment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "cost_centre_assignment" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"cost_centre_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"environment" text DEFAULT '*'::text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: price_sheet; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "price_sheet" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'draft'::text NOT NULL,
	"effective_from" timestamp with time zone DEFAULT now() NOT NULL,
	"effective_to" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_sheet_currency_check" CHECK ((currency ~ '^[a-z]{3}$'::text)),
	CONSTRAINT "price_sheet_status_check" CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'archived'::text]))),
	CONSTRAINT "price_sheet_version_check" CHECK ((version > 0))
);

--> statement-breakpoint

--
-- Name: price_sheet_rate; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "price_sheet_rate" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"price_sheet_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"unit" text NOT NULL,
	"unit_size" bigint NOT NULL,
	"price_minor" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_sheet_rate_metric_check" CHECK ((metric = ANY (ARRAY['cpu_core_seconds'::text, 'memory_byte_seconds'::text, 'egress_bytes'::text, 'storage_byte_seconds'::text]))),
	CONSTRAINT "price_sheet_rate_price_minor_check" CHECK ((price_minor >= 0)),
	CONSTRAINT "price_sheet_rate_unit_size_check" CHECK ((unit_size > 0))
);

--> statement-breakpoint

--
-- Name: billing_plan_price billing_plan_price_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "billing_plan_price"
    ADD CONSTRAINT "billing_plan_price_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: budget budget_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "budget"
    ADD CONSTRAINT "budget_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: budget_alert budget_alert_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "budget_alert"
    ADD CONSTRAINT "budget_alert_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cost_centre cost_centre_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cost_centre"
    ADD CONSTRAINT "cost_centre_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: cost_centre_assignment cost_centre_assignment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "cost_centre_assignment"
    ADD CONSTRAINT "cost_centre_assignment_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: price_sheet price_sheet_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "price_sheet"
    ADD CONSTRAINT "price_sheet_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: price_sheet_rate price_sheet_rate_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "price_sheet_rate"
    ADD CONSTRAINT "price_sheet_rate_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: billing_plan_price_currency_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "billing_plan_price_currency_active_idx" ON billing_plan_price USING btree (currency, active);

--> statement-breakpoint

--
-- Name: billing_plan_price_plan_currency_interval_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "billing_plan_price_plan_currency_interval_key" ON billing_plan_price USING btree (plan_id, currency, "interval");

--> statement-breakpoint

--
-- Name: budget_alert_budget_period_threshold_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "budget_alert_budget_period_threshold_key" ON budget_alert USING btree (budget_id, period_start, threshold_percent);

--> statement-breakpoint

--
-- Name: budget_alert_org_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "budget_alert_org_created_idx" ON budget_alert USING btree (organization_id, created_at);

--> statement-breakpoint

--
-- Name: budget_org_enabled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "budget_org_enabled_idx" ON budget USING btree (organization_id, enabled);

--> statement-breakpoint

--
-- Name: budget_org_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "budget_org_name_key" ON budget USING btree (organization_id, name);

--> statement-breakpoint

--
-- Name: cost_centre_assignment_cost_centre_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cost_centre_assignment_cost_centre_idx" ON cost_centre_assignment USING btree (cost_centre_id);

--> statement-breakpoint

--
-- Name: cost_centre_assignment_org_project_environment_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "cost_centre_assignment_org_project_environment_key" ON cost_centre_assignment USING btree (organization_id, project_id, environment);

--> statement-breakpoint

--
-- Name: cost_centre_org_code_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "cost_centre_org_code_key" ON cost_centre USING btree (organization_id, code);

--> statement-breakpoint

--
-- Name: cost_centre_org_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "cost_centre_org_idx" ON cost_centre USING btree (organization_id);

--> statement-breakpoint

--
-- Name: price_sheet_active_currency_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "price_sheet_active_currency_key" ON price_sheet USING btree (currency) WHERE (status = 'active'::text);

--> statement-breakpoint

--
-- Name: price_sheet_rate_sheet_metric_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "price_sheet_rate_sheet_metric_key" ON price_sheet_rate USING btree (price_sheet_id, metric);

--> statement-breakpoint

--
-- Name: price_sheet_version_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "price_sheet_version_key" ON price_sheet USING btree (version);
