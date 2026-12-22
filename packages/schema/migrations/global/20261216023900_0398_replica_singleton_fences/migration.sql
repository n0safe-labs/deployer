-- 0398_replica_singleton_fences.sql
-- I07 feature 1: replica-safe singleton duty fencing.
--
-- Idempotent on purpose: a restored volume that kept the DDL but lost the
-- migration journal re-runs every statement safely. Each acquisition writes a
-- new row with a strictly higher epoch per duty; `(duty, epoch)` is unique so a
-- fencing token can never be reissued. Only the unreleased, unexpired row is
-- the current leader record.

CREATE TABLE IF NOT EXISTS "replica_singleton_fences" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "duty" text NOT NULL,
    "holder_id" text NOT NULL,
    "epoch" integer NOT NULL,
    "acquired_at" timestamp with time zone DEFAULT now() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "released_at" timestamp with time zone,
    CONSTRAINT "replica_singleton_fences_epoch_check" CHECK ("epoch" > 0),
    CONSTRAINT "replica_singleton_fences_duty_check" CHECK (char_length("duty") BETWEEN 1 AND 128),
    CONSTRAINT "replica_singleton_fences_holder_id_check" CHECK (char_length("holder_id") BETWEEN 1 AND 128)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "replica_singleton_fences_duty_epoch_uidx"
    ON "replica_singleton_fences" ("duty", "epoch");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "replica_singleton_fences_duty_released_idx"
    ON "replica_singleton_fences" ("duty", "released_at");
