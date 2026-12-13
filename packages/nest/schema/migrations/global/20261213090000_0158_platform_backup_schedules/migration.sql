-- 0158_platform_backup_schedules.sql
-- C04: the single control-plane backup schedule.
--
-- ── WHY A TABLE AND NOT ANOTHER ENV VARIABLE ────────────────────────────────
-- The runtime's environment-first scheduler cannot be changed without a deploy,
-- and two replicas cannot agree on a value only one container reads. The BFF's
-- scheduler reads this row, so changing the cadence, retention or drill policy
-- from the console survives a restart and is visible to every replica.
--
-- ── WHAT IS NOT STORED HERE ─────────────────────────────────────────────────
-- Destination credentials (`BACKUP_S3_*`) and the encryption key stay in the
-- environment: they are secrets, and a queryable row is the wrong place for
-- them. `last_*` columns are observations of attempts, not a claim that an
-- archive exists.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally, so a restored volume that still has
-- the DDL but lost the migration journal can re-run this safely.

CREATE TABLE IF NOT EXISTS "platform_backup_schedules" (
    "id" text PRIMARY KEY NOT NULL DEFAULT 'default',
    "enabled" boolean NOT NULL DEFAULT false,
    "interval_seconds" integer NOT NULL DEFAULT 86400,
    "retention_keep" integer NOT NULL DEFAULT 7,
    "drill_after" boolean NOT NULL DEFAULT true,
    "lease_owner" text,
    "lease_until" timestamp with time zone,
    "last_attempt_at" timestamp with time zone,
    "last_success_at" timestamp with time zone,
    "last_backup_id" uuid,
    "last_error" text,
    "updated_by" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "platform_backup_schedules_singleton_check"
        CHECK ("id" = 'default'),
    CONSTRAINT "platform_backup_schedules_interval_check"
        CHECK ("interval_seconds" BETWEEN 300 AND 2678400),
    CONSTRAINT "platform_backup_schedules_retention_check"
        CHECK ("retention_keep" BETWEEN 1 AND 100)
);

-- The singleton row. A schedule the operator never saved is DISABLED: the
-- absence of a row must not silently mean "back up every day".
INSERT INTO "platform_backup_schedules" ("id")
VALUES ('default')
ON CONFLICT ("id") DO NOTHING;
