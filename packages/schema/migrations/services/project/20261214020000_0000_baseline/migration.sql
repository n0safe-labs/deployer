-- Baseline of the project service's OWN database (database-per-service).
-- Generated from the real global schema, restricted to tables owned by project.
-- Cross-database references are removed; infrastructure tables follow.


CREATE OR REPLACE FUNCTION mirror_project_collaborator_to_group_grant()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'DELETE' THEN
        DELETE FROM "group_grants" gg
        USING "groups" g
        WHERE gg."group_id" = g."id"
          AND g."project_id" = OLD."project_id"
          AND gg."subject_type" = 'user'
          AND gg."subject_id" = OLD."user_id";
        RETURN OLD;
    END IF;

    -- Ownership is the project row, never a collaborator role.
    IF NEW."role"::text NOT IN ('maintainer', 'deployer', 'viewer') THEN
        RETURN NEW;
    END IF;

    INSERT INTO "group_grants" (
        "id", "group_id", "subject_type", "subject_id", "role", "created_by",
        "created_at", "updated_at"
    )
    SELECT
        gen_random_uuid(),
        g."id",
        'user',
        NEW."user_id",
        CASE NEW."role"::text
            WHEN 'maintainer' THEN 'maintainer'
            WHEN 'deployer' THEN 'developer'
            WHEN 'viewer' THEN 'viewer'
        END,
        COALESCE(NEW."invited_by", 'project_collaborators'),
        now(),
        now()
    FROM "groups" g
    WHERE g."project_id" = NEW."project_id"
    ON CONFLICT ("group_id", "subject_type", "subject_id")
    DO UPDATE SET
        "role" = EXCLUDED."role",
        "updated_at" = now();

    RETURN NEW;
END;
$function$
;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION stamp_environment_organization_id()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    parent_organization_id text;
BEGIN
    SELECT p."organization_id" INTO parent_organization_id
    FROM "projects" p
    WHERE p."id" = NEW."project_id";

    IF parent_organization_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW."organization_id" IS NOT NULL
       AND NEW."organization_id" <> parent_organization_id THEN
        RAISE EXCEPTION
            'cross-tenant move refused: environments.organization_id % does not match projects.organization_id % for project %',
            NEW."organization_id", parent_organization_id, NEW."project_id";
    END IF;

    NEW."organization_id" := parent_organization_id;
    RETURN NEW;
END;
$function$
;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION stamp_environment_variable_organization_id()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    parent_organization_id text;
BEGIN
    SELECT e."organization_id" INTO parent_organization_id
    FROM "environments" e
    WHERE e."id" = NEW."environment_id";

    IF parent_organization_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW."organization_id" IS NOT NULL
       AND NEW."organization_id" <> parent_organization_id THEN
        RAISE EXCEPTION
            'cross-tenant move refused: environment_variables.organization_id % does not match environments.organization_id % for environment %',
            NEW."organization_id", parent_organization_id, NEW."environment_id";
    END IF;

    NEW."organization_id" := parent_organization_id;
    RETURN NEW;
END;
$function$
;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION stamp_service_organization_id()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    parent_organization_id text;
BEGIN
    SELECT p."organization_id" INTO parent_organization_id
    FROM "projects" p
    WHERE p."id" = NEW."project_id";

    IF parent_organization_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW."organization_id" IS NOT NULL
       AND NEW."organization_id" <> parent_organization_id THEN
        RAISE EXCEPTION
            'cross-tenant move refused: services.organization_id % does not match projects.organization_id % for project %',
            NEW."organization_id", parent_organization_id, NEW."project_id";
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
-- Name: api_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "api_keys" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"project_id" uuid,
	"name" text NOT NULL,
	"key_hash" text NOT NULL,
	"key_preview" text NOT NULL,
	"scopes" jsonb,
	"last_used" timestamp,
	"expires_at" timestamp,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"organization_id" text NOT NULL
);

--> statement-breakpoint

--
-- Name: config_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "config_files" (
	"id" text NOT NULL,
	"traefik_config_id" text NOT NULL,
	"file_path" text NOT NULL,
	"file_size" integer,
	"checksum" text,
	"permissions" text DEFAULT '644'::text,
	"owner" text DEFAULT 'traefik'::text,
	"exists" boolean DEFAULT false,
	"is_writable" boolean DEFAULT true,
	"last_write_attempt" timestamp,
	"write_error_message" text,
	"container_path" text,
	"mount_point" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: config_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "config_revisions" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"commit_sha" text,
	"parents" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"author_name" text,
	"author_email" text,
	"signature" jsonb,
	"operation" config_revision_operation DEFAULT 'apply'::config_revision_operation NOT NULL,
	"rollback_of" text,
	"expected_plan_hash" text,
	"actual_plan_hash" text,
	"plan" jsonb,
	"applied_by" text,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" config_revision_source DEFAULT 'git'::config_revision_source NOT NULL,
	"resource_type" config_revision_resource_type,
	"resource_id" uuid,
	"snapshot" jsonb,
	"snapshot_hash" text,
	"parent_revision_id" uuid
);

--> statement-breakpoint

--
-- Name: declarative_plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "declarative_plans" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"actor_id" text,
	"operation" text NOT NULL,
	"status" text NOT NULL,
	"manifest_hash" text NOT NULL,
	"plan_hash" text NOT NULL,
	"expected_plan_hash" text,
	"summary" jsonb NOT NULL,
	"changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"diagnostics" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"secret_references" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "declarative_plans_operation_check" CHECK ((operation = ANY (ARRAY['plan'::text, 'apply'::text]))),
	CONSTRAINT "declarative_plans_status_check" CHECK ((status = ANY (ARRAY['planned'::text, 'running'::text, 'applied'::text, 'refused'::text, 'failed'::text])))
);

--> statement-breakpoint

--
-- Name: deployment_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "deployment_templates" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"kind" template_kind NOT NULL,
	"scope" template_scope DEFAULT 'project'::template_scope NOT NULL,
	"version" text DEFAULT '1.0.0'::text NOT NULL,
	"status" template_status DEFAULT 'draft'::template_status NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"metadata" jsonb,
	"config" jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: domain_certificates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "domain_certificates" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_domain_id" uuid NOT NULL,
	"host" varchar(255) NOT NULL,
	"status" text DEFAULT 'missing'::text NOT NULL,
	"issuer" text,
	"subject" text,
	"not_before" timestamp,
	"not_after" timestamp,
	"last_error" text,
	"last_checked_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: domain_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "domain_configs" (
	"id" text NOT NULL,
	"project_id" uuid NOT NULL,
	"domain" text NOT NULL,
	"subdomain" text,
	"full_domain" text NOT NULL,
	"ssl_enabled" boolean DEFAULT false,
	"ssl_provider" text,
	"certificate_path" text,
	"middleware" jsonb,
	"dns_status" text DEFAULT 'pending'::text,
	"dns_records" jsonb,
	"dns_last_checked" timestamp,
	"dns_error_message" text,
	"is_active" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: environment_access_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "environment_access_logs" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"environment_id" uuid NOT NULL,
	"user_id" text,
	"action" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"metadata" jsonb,
	"timestamp" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: environment_matrix_rows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "environment_matrix_rows" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"environment_id" uuid NOT NULL,
	"key" text NOT NULL,
	"scope" text DEFAULT 'runtime'::text NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"value_type" text DEFAULT 'string'::text NOT NULL,
	"allowed_values" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"secret_ref" text,
	"description" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "environment_matrix_rows_scope_check" CHECK ((scope = ANY (ARRAY['runtime'::text, 'build'::text, 'both'::text]))),
	CONSTRAINT "environment_matrix_rows_value_type_check" CHECK ((value_type = ANY (ARRAY['string'::text, 'number'::text, 'boolean'::text, 'url'::text])))
);

--> statement-breakpoint

--
-- Name: environment_services; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "environment_services" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"environment_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"service_config" jsonb,
	"is_deployed" boolean DEFAULT false NOT NULL,
	"last_deployment_id" uuid,
	"deployment_status" text DEFAULT 'pending'::text,
	"health_status" text DEFAULT 'unknown'::text,
	"last_health_check" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: environment_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "environment_templates" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"type" environment_type NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"default_variables" jsonb DEFAULT '[]'::jsonb,
	"variable_definitions" jsonb DEFAULT '[]'::jsonb,
	"deployment_settings" jsonb,
	"security_settings" jsonb,
	"created_by" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: environment_variables; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "environment_variables" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"environment_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"is_secret" boolean DEFAULT false NOT NULL,
	"description" text,
	"category" text,
	"is_dynamic" boolean DEFAULT false NOT NULL,
	"template" text,
	"resolution_status" variable_resolution_status DEFAULT 'resolved'::variable_resolution_status,
	"resolved_value" text,
	"resolution_error" text,
	"last_resolved" timestamp,
	"references" jsonb DEFAULT '[]'::jsonb,
	"created_by" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"preview_value" text,
	"is_preview" boolean DEFAULT false NOT NULL,
	"service_id" uuid,
	"secret_version" integer DEFAULT 1 NOT NULL,
	"previous_value" text,
	"previous_version" integer,
	"rotated_at" timestamp,
	"organization_id" text NOT NULL
);

--> statement-breakpoint

--
-- Name: environments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "environments" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"type" environment_type NOT NULL,
	"status" environment_status DEFAULT 'pending'::environment_status NOT NULL,
	"template_id" uuid,
	"project_id" uuid NOT NULL,
	"domain_config" jsonb,
	"network_config" jsonb,
	"deployment_config" jsonb,
	"resource_limits" jsonb,
	"preview_settings" jsonb,
	"metadata" jsonb,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"kind" environment_kind DEFAULT 'stable'::environment_kind NOT NULL,
	"rules" jsonb,
	"trigger" jsonb,
	"require_approval" boolean DEFAULT false NOT NULL,
	"organization_id" text NOT NULL
);

--> statement-breakpoint

--
-- Name: group_blueprints; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "group_blueprints" (
	"group_id" uuid NOT NULL,
	"stack" text,
	"primitive" text,
	"builder" text,
	"runner_kind" text,
	"tier" text,
	"owner" text,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: group_dependencies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "group_dependencies" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"depends_on_group_id" uuid,
	"depends_on_service_id" uuid,
	"is_required" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "group_dependencies_target_check" CHECK (((((depends_on_group_id IS NOT NULL))::integer + ((depends_on_service_id IS NOT NULL))::integer) = 1))
);

--> statement-breakpoint

--
-- Name: group_environments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "group_environments" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" varchar(32) NOT NULL,
	"order" integer DEFAULT 0 NOT NULL,
	"enforced" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: group_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "group_grants" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"role" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: group_service_environments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "group_service_environments" (
	"service_id" uuid NOT NULL,
	"environment_id" uuid NOT NULL
);

--> statement-breakpoint

--
-- Name: group_setting_allows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "group_setting_allows" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"key" text NOT NULL,
	"env_kind" text,
	"allow" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: group_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "group_settings" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"enforced" boolean DEFAULT false NOT NULL,
	"env_kind" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "groups" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"parent_id" uuid,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"project_id" uuid,
	"reserved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"organization_id" text NOT NULL
);

--> statement-breakpoint

--
-- Name: network_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "network_policies" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"effect" varchar(8) NOT NULL,
	"from_service_id" uuid,
	"to_service_id" uuid,
	"port" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: project_collaborators; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "project_collaborators" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"role" project_role DEFAULT 'member'::project_role NOT NULL,
	"permissions" jsonb,
	"invited_by" text,
	"invited_at" timestamp NOT NULL,
	"accepted_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: project_domains; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "project_domains" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"allowed_subdomains" varchar(100)[] DEFAULT '{}'::varchar[] NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"domain" varchar(255) NOT NULL,
	"verification_status" verification_status DEFAULT 'pending'::verification_status NOT NULL,
	"verification_method" verification_method DEFAULT 'txt_record'::verification_method NOT NULL,
	"verification_token" varchar(255) NOT NULL,
	"dns_record_checked" boolean DEFAULT false NOT NULL,
	"last_verification_attempt" timestamp,
	"verified_at" timestamp
);

--> statement-breakpoint

--
-- Name: project_scan_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "project_scan_config" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"auto_scan_enabled" boolean DEFAULT false NOT NULL,
	"engines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"service_filters" jsonb DEFAULT 'null'::jsonb,
	"last_scan_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "projects" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"base_domain" text,
	"owner_id" text NOT NULL,
	"settings" jsonb,
	"metadata" jsonb,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"network" jsonb,
	"plan_id" text DEFAULT 'free'::text NOT NULL,
	"organization_id" text NOT NULL
);

--> statement-breakpoint

--
-- Name: route_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "route_configs" (
	"id" text NOT NULL,
	"domain_config_id" text NOT NULL,
	"deployment_id" uuid,
	"route_name" text NOT NULL,
	"service_name" text NOT NULL,
	"container_name" text,
	"target_port" integer NOT NULL,
	"path_prefix" text,
	"priority" integer DEFAULT 1,
	"middleware" jsonb,
	"health_check" jsonb,
	"is_active" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: secret_references; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "secret_references" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"environment_id" uuid NOT NULL,
	"variable_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: secret_scan_findings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "secret_scan_findings" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"environment_id" uuid NOT NULL,
	"service_id" uuid,
	"variable_id" uuid,
	"deployment_id" uuid,
	"key" text,
	"provider" text NOT NULL,
	"confidence" text NOT NULL,
	"preview" text NOT NULL,
	"fingerprint" text NOT NULL,
	"policy" text NOT NULL,
	"source" text NOT NULL,
	"detected_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: service_bindings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_bindings" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"consumer_id" uuid NOT NULL,
	"provider_port_id" uuid NOT NULL,
	"alias" text NOT NULL,
	"env_var" text,
	"consumer_env_id" uuid,
	"provider_env_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: service_compose_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_compose_reviews" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"provider" text DEFAULT 'github'::text NOT NULL,
	"app_id" text DEFAULT ''::text NOT NULL,
	"owner" text NOT NULL,
	"repo" text NOT NULL,
	"branch" text DEFAULT ''::text NOT NULL,
	"path" text NOT NULL,
	"fingerprint" text NOT NULL,
	"reviewed_fingerprint" text NOT NULL,
	"service_config_hash" text DEFAULT ''::text NOT NULL,
	"baseline_snapshot" jsonb NOT NULL,
	"pending_snapshot" jsonb,
	"pending_diff" jsonb,
	"pending_fingerprint" text,
	"pending_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: service_config_references; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_config_references" (
	"id" text NOT NULL,
	"service_id" uuid NOT NULL,
	"traefik_config_id" text NOT NULL,
	"reference_type" text NOT NULL,
	"priority" integer DEFAULT 0,
	"is_active" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: service_dependencies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_dependencies" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"depends_on_service_id" uuid NOT NULL,
	"is_required" boolean DEFAULT true NOT NULL,
	"created_at" timestamp NOT NULL,
	"target_config" jsonb DEFAULT '{}'::jsonb NOT NULL
);

--> statement-breakpoint

--
-- Name: service_domain_mappings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_domain_mappings" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"project_domain_id" uuid NOT NULL,
	"subdomain" varchar(63),
	"base_path" varchar(255),
	"is_primary" boolean DEFAULT false NOT NULL,
	"ssl_enabled" boolean DEFAULT true NOT NULL,
	"ssl_provider" ssl_provider DEFAULT 'letsencrypt'::ssl_provider NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb
);

--> statement-breakpoint

--
-- Name: service_environments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_environments" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"environment_id" uuid NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"overrides" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: service_patches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_patches" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"path" text NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: service_ports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_ports" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"name" text NOT NULL,
	"number" integer NOT NULL,
	"protocol" varchar(16) NOT NULL,
	"exposure_kind" varchar(16) NOT NULL,
	"exposure_group_id" uuid,
	"confirmed" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: service_release_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_release_policies" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"policy" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: service_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "service_settings" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"key" text NOT NULL,
	"env_kind" text,
	"value" jsonb NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: services; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "services" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"type" service_type NOT NULL,
	"provider_id" service_provider_type NOT NULL,
	"provider_config" jsonb,
	"builder_id" service_runner_type NOT NULL,
	"builder_config" jsonb,
	"port" integer,
	"environment_variables" jsonb,
	"resource_limits" jsonb,
	"health_check_path" text DEFAULT '/health'::text,
	"health_check_interval" integer DEFAULT 30,
	"health_check_timeout" integer DEFAULT 10,
	"health_check_retries" integer DEFAULT 3,
	"deployment_retention" jsonb DEFAULT '{"autoCleanup": true, "keepArtifacts": true, "maxSuccessfulDeployments": 5}'::jsonb,
	"traefik_config" jsonb,
	"custom_domains" jsonb,
	"is_active" boolean DEFAULT true NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"parent_id" uuid,
	"parent_path" text,
	"depth" integer DEFAULT 0 NOT NULL,
	"implements_contract" jsonb,
	"preview" jsonb,
	"network" jsonb,
	"secret_environment_variables" jsonb,
	"deploy_hook_token_hash" text,
	"deploy_hook_token_prefix" text,
	"deploy_hook_rotated_at" timestamp,
	"processes" jsonb,
	"port_mappings" jsonb,
	"replicas" integer DEFAULT 1 NOT NULL,
	"restart_policy" jsonb,
	"environment_variables_audit" jsonb,
	"health_check_method" text DEFAULT 'GET'::text,
	"health_check_scheme" text DEFAULT 'http'::text,
	"health_check_host" text DEFAULT '127.0.0.1'::text,
	"health_check_port" integer,
	"health_check_start_period" integer DEFAULT 0,
	"health_check_expected_status" integer,
	"health_check_expected_text" text,
	"health_check_command" text,
	"environment_variable_scopes" jsonb,
	"group_id" uuid,
	"sidecars" jsonb,
	"config_files" jsonb,
	"organization_id" text NOT NULL
);

--> statement-breakpoint

--
-- Name: template_catalogue_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "template_catalogue_state" (
	"key" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: template_installations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "template_installations" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL,
	"template_key" text NOT NULL,
	"template_version" text NOT NULL,
	"project_id" uuid NOT NULL,
	"environment_id" uuid,
	"service_id" uuid,
	"name" text NOT NULL,
	"status" text DEFAULT 'installed'::text NOT NULL,
	"deployment_id" uuid,
	"created_by" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: variable_group_attachments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "variable_group_attachments" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"service_id" uuid,
	"environment_id" uuid,
	"priority" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "variable_group_attachments_one_target" CHECK ((num_nonnulls(service_id, environment_id) = 1))
);

--> statement-breakpoint

--
-- Name: variable_group_variables; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "variable_group_variables" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"is_secret" boolean DEFAULT false NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint

--
-- Name: variable_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "variable_groups" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid,
	"name" text NOT NULL,
	"description" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"organization_id" text NOT NULL
);

--> statement-breakpoint

--
-- Name: variable_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "variable_templates" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"variables" jsonb DEFAULT '[]'::jsonb,
	"is_system" boolean DEFAULT false NOT NULL,
	"usage_count" integer DEFAULT 0 NOT NULL,
	"last_used" timestamp,
	"created_by" text,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL,
	"project_id" uuid
);

--> statement-breakpoint

--
-- Name: webhooks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "webhooks" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"service_id" uuid,
	"source_type" source_type NOT NULL,
	"webhook_url" text NOT NULL,
	"external_webhook_id" text,
	"secret" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_triggered" timestamp,
	"trigger_count" integer DEFAULT 0 NOT NULL,
	"settings" jsonb,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

--> statement-breakpoint

--
-- Name: api_keys api_keys_key_hash_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "api_keys"
    ADD CONSTRAINT "api_keys_key_hash_unique" UNIQUE (key_hash);

--> statement-breakpoint

--
-- Name: api_keys api_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "api_keys"
    ADD CONSTRAINT "api_keys_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: config_files config_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "config_files"
    ADD CONSTRAINT "config_files_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: config_revisions config_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "config_revisions"
    ADD CONSTRAINT "config_revisions_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: declarative_plans declarative_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "declarative_plans"
    ADD CONSTRAINT "declarative_plans_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: deployment_templates deployment_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "deployment_templates"
    ADD CONSTRAINT "deployment_templates_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: domain_certificates domain_certificates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "domain_certificates"
    ADD CONSTRAINT "domain_certificates_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: domain_configs domain_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "domain_configs"
    ADD CONSTRAINT "domain_configs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: environment_access_logs environment_access_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "environment_access_logs"
    ADD CONSTRAINT "environment_access_logs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: environment_matrix_rows environment_matrix_rows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "environment_matrix_rows"
    ADD CONSTRAINT "environment_matrix_rows_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: environment_services environment_services_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "environment_services"
    ADD CONSTRAINT "environment_services_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: environment_templates environment_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "environment_templates"
    ADD CONSTRAINT "environment_templates_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: environment_variables environment_variables_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "environment_variables"
    ADD CONSTRAINT "environment_variables_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: environments environments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "environments"
    ADD CONSTRAINT "environments_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: group_blueprints group_blueprints_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "group_blueprints"
    ADD CONSTRAINT "group_blueprints_pkey" PRIMARY KEY (group_id);

--> statement-breakpoint

--
-- Name: group_dependencies group_dependencies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "group_dependencies"
    ADD CONSTRAINT "group_dependencies_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: group_environments group_environments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "group_environments"
    ADD CONSTRAINT "group_environments_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: group_grants group_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "group_grants"
    ADD CONSTRAINT "group_grants_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: group_setting_allows group_setting_allows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "group_setting_allows"
    ADD CONSTRAINT "group_setting_allows_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: group_settings group_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "group_settings"
    ADD CONSTRAINT "group_settings_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: groups groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "groups"
    ADD CONSTRAINT "groups_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: network_policies network_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "network_policies"
    ADD CONSTRAINT "network_policies_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: project_collaborators project_collaborators_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "project_collaborators"
    ADD CONSTRAINT "project_collaborators_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: project_domains project_domains_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "project_domains"
    ADD CONSTRAINT "project_domains_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: project_scan_config project_scan_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "project_scan_config"
    ADD CONSTRAINT "project_scan_config_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: project_scan_config project_scan_config_project_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "project_scan_config"
    ADD CONSTRAINT "project_scan_config_project_id_unique" UNIQUE (project_id);

--> statement-breakpoint

--
-- Name: projects projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "projects"
    ADD CONSTRAINT "projects_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: route_configs route_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "route_configs"
    ADD CONSTRAINT "route_configs_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: secret_references secret_references_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "secret_references"
    ADD CONSTRAINT "secret_references_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: secret_scan_findings secret_scan_findings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "secret_scan_findings"
    ADD CONSTRAINT "secret_scan_findings_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_bindings service_bindings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_bindings"
    ADD CONSTRAINT "service_bindings_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_compose_reviews service_compose_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_compose_reviews"
    ADD CONSTRAINT "service_compose_reviews_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_config_references service_config_references_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_config_references"
    ADD CONSTRAINT "service_config_references_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_dependencies service_dependencies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_dependencies"
    ADD CONSTRAINT "service_dependencies_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_domain_mappings service_domain_mappings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_domain_mappings"
    ADD CONSTRAINT "service_domain_mappings_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_environments service_environments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_environments"
    ADD CONSTRAINT "service_environments_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_environments service_environments_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_environments"
    ADD CONSTRAINT "service_environments_unique" UNIQUE (service_id, environment_id);

--> statement-breakpoint

--
-- Name: service_patches service_patches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_patches"
    ADD CONSTRAINT "service_patches_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_ports service_ports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_ports"
    ADD CONSTRAINT "service_ports_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_release_policies service_release_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_release_policies"
    ADD CONSTRAINT "service_release_policies_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: service_settings service_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "service_settings"
    ADD CONSTRAINT "service_settings_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: services services_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "services"
    ADD CONSTRAINT "services_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: template_catalogue_state template_catalogue_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "template_catalogue_state"
    ADD CONSTRAINT "template_catalogue_state_pkey" PRIMARY KEY (key);

--> statement-breakpoint

--
-- Name: template_installations template_installations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "template_installations"
    ADD CONSTRAINT "template_installations_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: variable_group_attachments variable_group_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "variable_group_attachments"
    ADD CONSTRAINT "variable_group_attachments_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: variable_group_variables variable_group_variables_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "variable_group_variables"
    ADD CONSTRAINT "variable_group_variables_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: variable_groups variable_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "variable_groups"
    ADD CONSTRAINT "variable_groups_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: variable_templates variable_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "variable_templates"
    ADD CONSTRAINT "variable_templates_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: webhooks webhooks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "webhooks"
    ADD CONSTRAINT "webhooks_pkey" PRIMARY KEY (id);

--> statement-breakpoint

--
-- Name: api_keys_organization_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "api_keys_organization_id_idx" ON api_keys USING btree (organization_id);

--> statement-breakpoint

--
-- Name: config_revisions_commit_plan_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "config_revisions_commit_plan_idx" ON config_revisions USING btree (commit_sha, actual_plan_hash);

--> statement-breakpoint

--
-- Name: config_revisions_resource_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "config_revisions_resource_idx" ON config_revisions USING btree (resource_type, resource_id, applied_at);

--> statement-breakpoint

--
-- Name: declarative_plans_plan_hash_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "declarative_plans_plan_hash_idx" ON declarative_plans USING btree (plan_hash);

--> statement-breakpoint

--
-- Name: declarative_plans_project_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "declarative_plans_project_created_idx" ON declarative_plans USING btree (project_id, created_at);

--> statement-breakpoint

--
-- Name: deployment_templates_key_version_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "deployment_templates_key_version_uidx" ON deployment_templates USING btree (key, version);

--> statement-breakpoint

--
-- Name: domain_certificates_domain_host_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "domain_certificates_domain_host_unique" ON domain_certificates USING btree (project_domain_id, host);

--> statement-breakpoint

--
-- Name: domain_certificates_not_after_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "domain_certificates_not_after_idx" ON domain_certificates USING btree (not_after);

--> statement-breakpoint

--
-- Name: domain_certificates_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "domain_certificates_status_idx" ON domain_certificates USING btree (status);

--> statement-breakpoint

--
-- Name: environment_matrix_rows_environment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "environment_matrix_rows_environment_idx" ON environment_matrix_rows USING btree (environment_id);

--> statement-breakpoint

--
-- Name: environment_matrix_rows_environment_key_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "environment_matrix_rows_environment_key_uidx" ON environment_matrix_rows USING btree (environment_id, key);

--> statement-breakpoint

--
-- Name: environment_matrix_rows_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "environment_matrix_rows_project_idx" ON environment_matrix_rows USING btree (project_id);

--> statement-breakpoint

--
-- Name: environment_variables_environment_id_key_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "environment_variables_environment_id_key_unique" ON environment_variables USING btree (environment_id, key);

--> statement-breakpoint

--
-- Name: environment_variables_environment_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "environment_variables_environment_service_idx" ON environment_variables USING btree (environment_id, service_id);

--> statement-breakpoint

--
-- Name: environment_variables_organization_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "environment_variables_organization_id_idx" ON environment_variables USING btree (organization_id);

--> statement-breakpoint

--
-- Name: environments_organization_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "environments_organization_id_idx" ON environments USING btree (organization_id);

--> statement-breakpoint

--
-- Name: environments_project_name_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "environments_project_name_uniq" ON environments USING btree (project_id, name);

--> statement-breakpoint

--
-- Name: environments_project_slug_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "environments_project_slug_uniq" ON environments USING btree (project_id, slug);

--> statement-breakpoint

--
-- Name: group_dependencies_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "group_dependencies_group_idx" ON group_dependencies USING btree (group_id);

--> statement-breakpoint

--
-- Name: group_dependencies_target_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "group_dependencies_target_group_idx" ON group_dependencies USING btree (depends_on_group_id);

--> statement-breakpoint

--
-- Name: group_dependencies_target_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "group_dependencies_target_service_idx" ON group_dependencies USING btree (depends_on_service_id);

--> statement-breakpoint

--
-- Name: group_dependencies_target_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "group_dependencies_target_uq" ON group_dependencies USING btree (group_id, COALESCE(depends_on_group_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(depends_on_service_id, '00000000-0000-0000-0000-000000000000'::uuid));

--> statement-breakpoint

--
-- Name: group_environments_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "group_environments_group_idx" ON group_environments USING btree (group_id);

--> statement-breakpoint

--
-- Name: group_environments_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "group_environments_name_idx" ON group_environments USING btree (group_id, name);

--> statement-breakpoint

--
-- Name: group_grants_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "group_grants_group_idx" ON group_grants USING btree (group_id);

--> statement-breakpoint

--
-- Name: group_grants_subject_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "group_grants_subject_idx" ON group_grants USING btree (group_id, subject_type, subject_id);

--> statement-breakpoint

--
-- Name: group_grants_subject_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "group_grants_subject_lookup_idx" ON group_grants USING btree (subject_type, subject_id);

--> statement-breakpoint

--
-- Name: group_service_environments_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "group_service_environments_idx" ON group_service_environments USING btree (service_id, environment_id);

--> statement-breakpoint

--
-- Name: group_setting_allows_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "group_setting_allows_group_idx" ON group_setting_allows USING btree (group_id);

--> statement-breakpoint

--
-- Name: group_setting_allows_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "group_setting_allows_scope_idx" ON group_setting_allows USING btree (group_id, key, COALESCE(env_kind, '*'::text));

--> statement-breakpoint

--
-- Name: group_settings_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "group_settings_group_idx" ON group_settings USING btree (group_id);

--> statement-breakpoint

--
-- Name: group_settings_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "group_settings_scope_idx" ON group_settings USING btree (group_id, key, COALESCE(env_kind, '*'::text));

--> statement-breakpoint

--
-- Name: groups_organization_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "groups_organization_id_idx" ON groups USING btree (organization_id);

--> statement-breakpoint

--
-- Name: groups_owner_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "groups_owner_idx" ON groups USING btree (owner_id);

--> statement-breakpoint

--
-- Name: groups_owner_parent_slug_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "groups_owner_parent_slug_idx" ON groups USING btree (owner_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), slug);

--> statement-breakpoint

--
-- Name: groups_parent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "groups_parent_idx" ON groups USING btree (parent_id);

--> statement-breakpoint

--
-- Name: groups_project_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "groups_project_idx" ON groups USING btree (project_id);

--> statement-breakpoint

--
-- Name: network_policies_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "network_policies_group_idx" ON network_policies USING btree (group_id);

--> statement-breakpoint

--
-- Name: project_collaborators_project_user_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "project_collaborators_project_user_uniq" ON project_collaborators USING btree (project_id, user_id);

--> statement-breakpoint

--
-- Name: project_collaborators_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "project_collaborators_user_idx" ON project_collaborators USING btree (user_id);

--> statement-breakpoint

--
-- Name: project_domains_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "project_domains_project_id_idx" ON project_domains USING btree (project_id);

--> statement-breakpoint

--
-- Name: project_domains_verification_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "project_domains_verification_status_idx" ON project_domains USING btree (verification_status);

--> statement-breakpoint

--
-- Name: projects_organization_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "projects_organization_id_idx" ON projects USING btree (organization_id);

--> statement-breakpoint

--
-- Name: projects_plan_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "projects_plan_id_idx" ON projects USING btree (plan_id);

--> statement-breakpoint

--
-- Name: secret_references_environment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "secret_references_environment_idx" ON secret_references USING btree (environment_id);

--> statement-breakpoint

--
-- Name: secret_references_project_name_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "secret_references_project_name_uidx" ON secret_references USING btree (project_id, name);

--> statement-breakpoint

--
-- Name: secret_references_variable_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "secret_references_variable_idx" ON secret_references USING btree (variable_id);

--> statement-breakpoint

--
-- Name: secret_scan_findings_environment_detected_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "secret_scan_findings_environment_detected_idx" ON secret_scan_findings USING btree (environment_id, detected_at);

--> statement-breakpoint

--
-- Name: secret_scan_findings_variable_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "secret_scan_findings_variable_idx" ON secret_scan_findings USING btree (variable_id);

--> statement-breakpoint

--
-- Name: service_bindings_consumer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_bindings_consumer_idx" ON service_bindings USING btree (consumer_id);

--> statement-breakpoint

--
-- Name: service_compose_reviews_service_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "service_compose_reviews_service_uniq" ON service_compose_reviews USING btree (service_id);

--> statement-breakpoint

--
-- Name: service_compose_reviews_source_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_compose_reviews_source_idx" ON service_compose_reviews USING btree (owner, repo, branch, path);

--> statement-breakpoint

--
-- Name: service_compose_reviews_updated_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_compose_reviews_updated_idx" ON service_compose_reviews USING btree (updated_at);

--> statement-breakpoint

--
-- Name: service_domain_mappings_project_domain_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_domain_mappings_project_domain_id_idx" ON service_domain_mappings USING btree (project_domain_id);

--> statement-breakpoint

--
-- Name: service_domain_mappings_service_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_domain_mappings_service_id_idx" ON service_domain_mappings USING btree (service_id);

--> statement-breakpoint

--
-- Name: service_environments_environment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_environments_environment_idx" ON service_environments USING btree (environment_id);

--> statement-breakpoint

--
-- Name: service_environments_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_environments_service_idx" ON service_environments USING btree (service_id);

--> statement-breakpoint

--
-- Name: service_patches_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_patches_service_idx" ON service_patches USING btree (service_id);

--> statement-breakpoint

--
-- Name: service_patches_service_path_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "service_patches_service_path_uniq" ON service_patches USING btree (service_id, path);

--> statement-breakpoint

--
-- Name: service_ports_number_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "service_ports_number_idx" ON service_ports USING btree (service_id, number, protocol);

--> statement-breakpoint

--
-- Name: service_ports_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_ports_service_idx" ON service_ports USING btree (service_id);

--> statement-breakpoint

--
-- Name: service_release_policies_service_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "service_release_policies_service_uniq" ON service_release_policies USING btree (service_id);

--> statement-breakpoint

--
-- Name: service_release_policies_updated_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_release_policies_updated_idx" ON service_release_policies USING btree (updated_at);

--> statement-breakpoint

--
-- Name: service_settings_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "service_settings_scope_idx" ON service_settings USING btree (service_id, key, COALESCE(env_kind, '*'::text));

--> statement-breakpoint

--
-- Name: service_settings_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "service_settings_service_idx" ON service_settings USING btree (service_id);

--> statement-breakpoint

--
-- Name: services_group_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "services_group_idx" ON services USING btree (group_id);

--> statement-breakpoint

--
-- Name: services_organization_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "services_organization_id_idx" ON services USING btree (organization_id);

--> statement-breakpoint

--
-- Name: services_parent_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "services_parent_id_idx" ON services USING btree (parent_id);

--> statement-breakpoint

--
-- Name: services_parent_path_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "services_parent_path_idx" ON services USING btree (parent_path);

--> statement-breakpoint

--
-- Name: services_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "services_project_id_idx" ON services USING btree (project_id);

--> statement-breakpoint

--
-- Name: services_project_name_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "services_project_name_uniq" ON services USING btree (project_id, name);

--> statement-breakpoint

--
-- Name: template_installations_project_service_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "template_installations_project_service_uidx" ON template_installations USING btree (project_id, service_id);

--> statement-breakpoint

--
-- Name: variable_group_attachments_environment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "variable_group_attachments_environment_idx" ON variable_group_attachments USING btree (group_id, environment_id) WHERE (environment_id IS NOT NULL);

--> statement-breakpoint

--
-- Name: variable_group_attachments_service_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "variable_group_attachments_service_idx" ON variable_group_attachments USING btree (group_id, service_id) WHERE (service_id IS NOT NULL);

--> statement-breakpoint

--
-- Name: variable_group_variables_group_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "variable_group_variables_group_key_idx" ON variable_group_variables USING btree (group_id, key);

--> statement-breakpoint

--
-- Name: variable_groups_organization_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "variable_groups_organization_id_idx" ON variable_groups USING btree (organization_id);

--> statement-breakpoint

--
-- Name: variable_groups_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "variable_groups_project_id_idx" ON variable_groups USING btree (project_id);

--> statement-breakpoint

--
-- Name: variable_templates_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "variable_templates_project_id_idx" ON variable_templates USING btree (project_id);

--> statement-breakpoint

--
-- Name: environment_variables environment_variables_organization_id_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER environment_variables_organization_id_trigger BEFORE INSERT OR UPDATE ON environment_variables FOR EACH ROW EXECUTE FUNCTION stamp_environment_variable_organization_id();

--> statement-breakpoint

--
-- Name: environments environments_organization_id_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER environments_organization_id_trigger BEFORE INSERT OR UPDATE ON environments FOR EACH ROW EXECUTE FUNCTION stamp_environment_organization_id();

--> statement-breakpoint

--
-- Name: project_collaborators project_collaborators_group_grant_mirror; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER project_collaborators_group_grant_mirror AFTER INSERT OR DELETE OR UPDATE ON project_collaborators FOR EACH ROW EXECUTE FUNCTION mirror_project_collaborator_to_group_grant();

--> statement-breakpoint

--
-- Name: services services_organization_id_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER services_organization_id_trigger BEFORE INSERT OR UPDATE ON services FOR EACH ROW EXECUTE FUNCTION stamp_service_organization_id();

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
