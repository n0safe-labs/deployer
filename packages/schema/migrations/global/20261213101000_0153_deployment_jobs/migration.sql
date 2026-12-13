-- 0153_deployment_jobs.sql
-- C02: durable deployment jobs — the per-claim ATTEMPT LEDGER beside
-- `deployment_queue_jobs`.
--
-- ── WHY A SECOND TABLE ─────────────────────────────────────────────────────
-- `deployment_queue_jobs` is the claim queue: one row per job, reused by every
-- retry. That is the right shape for claiming, but it cannot answer "which
-- attempt ran, under which lock token, and how did it end" — a re-claim
-- overwrites the previous holder. This table is append-per-attempt: every claim
-- creates a row, a retry creates a new one, and a terminal row is never
-- rewritten. The queue stays the authority for who may run; the ledger is the
-- durable record of what ran.
--
-- ── WHY `queue_job_id` IS SET NULL, NOT CASCADE ────────────────────────────
-- The queue prunes terminal rows after its retention window (DEPLOY-022). The
-- attempt history has to survive that prune, so deleting the queue row only
-- clears the link. `deployment_id` DOES cascade: deleting a deployment removes
-- the history it owns.
--
-- ── IDEMPOTENCY ────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that kept the
-- DDL but lost the journal can re-run this safely.

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'deployment_job_status') THEN
        CREATE TYPE "deployment_job_status" AS ENUM (
            'queued',
            'claimed',
            'running',
            'succeeded',
            'failed',
            'cancelled',
            'expired'
        );
    END IF;
END
$$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "deployment_jobs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "deployment_id" uuid NOT NULL,
    "queue_job_id" uuid,
    "idempotency_key" text NOT NULL,
    "attempt_key" text NOT NULL,
    "type" text NOT NULL,
    "status" "deployment_job_status" DEFAULT 'queued' NOT NULL,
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

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'deployment_jobs_deployment_id_deployments_id_fk'
    ) THEN
        ALTER TABLE "deployment_jobs"
            ADD CONSTRAINT "deployment_jobs_deployment_id_deployments_id_fk"
            FOREIGN KEY ("deployment_id") REFERENCES "deployments"("id")
            ON DELETE CASCADE ON UPDATE NO ACTION;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'deployment_jobs_queue_job_id_deployment_queue_jobs_id_fk'
    ) THEN
        ALTER TABLE "deployment_jobs"
            ADD CONSTRAINT "deployment_jobs_queue_job_id_deployment_queue_jobs_id_fk"
            FOREIGN KEY ("queue_job_id") REFERENCES "deployment_queue_jobs"("id")
            ON DELETE SET NULL ON UPDATE NO ACTION;
    END IF;
END
$$;
