-- Baseline of the health service's OWN database (database-per-service).
--
-- The three tables health owns, derived from the current health schema
-- (`src/global/health/health.ts`): the baseline matches the applied global schema.
-- The enum types below belong to shared tables health imports over postgres_fdw.
-- There are no foreign keys here: the cross-service foreign keys are dropped in global
-- migration 0179 and cleanup is the `service.deleted` event consumer's job.
-- A spec (`service-migrations.spec.ts`) checks this file against `src/service/health`,
-- so the two cannot drift apart silently.
CREATE TYPE "deployment_phase" AS ENUM ('queued', 'pulling_source', 'building', 'copying_files', 'creating_symlinks', 'updating_routes', 'health_check', 'active', 'failed');

--> statement-breakpoint

CREATE TYPE "deployment_status" AS ENUM ('pending', 'awaiting_approval', 'queued', 'building', 'deploying', 'success', 'failed', 'cancelled');

--> statement-breakpoint

CREATE TYPE "environment_kind" AS ENUM ('stable', 'preview', 'ephemeral');

--> statement-breakpoint

CREATE TYPE "environment_status" AS ENUM ('healthy', 'updating', 'error', 'pending', 'inactive');

--> statement-breakpoint

CREATE TYPE "environment_type" AS ENUM ('production', 'staging', 'preview', 'development');

--> statement-breakpoint

CREATE TYPE "service_provider_type" AS ENUM ('github', 'gitlab', 'gitea', 'bitbucket', 'container-registry', 'artifact-bundle', 'manual');

--> statement-breakpoint

CREATE TYPE "service_runner_type" AS ENUM ('manual', 'compose', 'orchestrator', 'kubernetes', 'nomad', 'static', 'worker-runtime', 'mock');

--> statement-breakpoint

CREATE TYPE "service_type" AS ENUM ('application', 'compose', 'sub-services', 'database', 'static', 'worker', 'kubernetes', 'nomad');

--> statement-breakpoint

CREATE TYPE "source_type" AS ENUM ('github', 'gitlab', 'git', 'upload', 'custom', 'gitea', 'bitbucket');

--> statement-breakpoint

CREATE TYPE "ssl_provider" AS ENUM ('letsencrypt', 'custom', 'none');

--> statement-breakpoint

CREATE TYPE "verification_method" AS ENUM ('txt_record', 'cname_record');

--> statement-breakpoint

CREATE TYPE "verification_status" AS ENUM ('pending', 'verified', 'failed');

--> statement-breakpoint

CREATE TABLE "health_check_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"cron_expression" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"batch_size" integer DEFAULT 10 NOT NULL,
	"timeout" integer DEFAULT 300 NOT NULL,
	"last_run" timestamp with time zone,
	"next_run" timestamp with time zone,
	"run_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "health_check_jobs_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "health_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"status" text NOT NULL,
	"message" text NOT NULL,
	"details" jsonb,
	"response_time" integer,
	"check_type" text NOT NULL,
	"check_config" jsonb NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"environment_id" uuid
);
--> statement-breakpoint
CREATE TABLE "service_health_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_id" uuid NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"check_type" text DEFAULT 'http' NOT NULL,
	"interval" integer DEFAULT 60 NOT NULL,
	"timeout" integer DEFAULT 30 NOT NULL,
	"retries" integer DEFAULT 3 NOT NULL,
	"start_period" integer DEFAULT 60 NOT NULL,
	"config" jsonb NOT NULL,
	"alert_on_failure" boolean DEFAULT true NOT NULL,
	"alert_webhook_url" text,
	"alert_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_health_configs_service_id_unique" UNIQUE("service_id")
);
--> statement-breakpoint
CREATE INDEX "health_checks_service_id_idx" ON "health_checks" USING btree ("service_id");
--> statement-breakpoint
CREATE INDEX "health_checks_checked_at_idx" ON "health_checks" USING btree ("checked_at");
--> statement-breakpoint
CREATE INDEX "health_checks_status_idx" ON "health_checks" USING btree ("status");
--> statement-breakpoint
CREATE INDEX "health_checks_service_checked_at_idx" ON "health_checks" USING btree ("service_id","checked_at" DESC);
--> statement-breakpoint
CREATE INDEX "health_checks_service_environment_checked_idx" ON "health_checks" USING btree ("service_id","environment_id","checked_at");
--> statement-breakpoint
CREATE INDEX "health_checks_environment_checked_idx" ON "health_checks" USING btree ("environment_id","checked_at");
--> statement-breakpoint
CREATE INDEX "service_health_configs_service_id_idx" ON "service_health_configs" USING btree ("service_id");

-- Outbox infrastructure tables (written by this service in its own transaction).
--

--> statement-breakpoint

CREATE TYPE "local_outbox_state" AS ENUM ('pending', 'dispatching', 'sent', 'failed', 'dead_letter');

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
