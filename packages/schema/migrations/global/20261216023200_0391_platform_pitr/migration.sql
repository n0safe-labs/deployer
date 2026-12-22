-- 0391_platform_pitr.sql
-- I05-4: platform/global Postgres PITR restore planner, scratch verification,
-- confirmed cutover and persisted ledger.
--
-- Idempotent on purpose: a restored volume that kept the DDL but lost the
-- migration journal re-runs every statement safely. No credential is stored in
-- any table; the archive destination is a label and the archive volume is a
-- named Docker volume separate from the live data volume.

CREATE TABLE IF NOT EXISTS "platform_pitr_config" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "config_key" text DEFAULT 'default' NOT NULL,
    "enabled" boolean DEFAULT false NOT NULL,
    "status" text DEFAULT 'disabled' NOT NULL,
    "archive_volume" text DEFAULT 'deployer-platform-pitr-wal' NOT NULL,
    "archive_destination" text DEFAULT 'local-volume' NOT NULL,
    "base_interval_seconds" integer DEFAULT 86400 NOT NULL,
    "base_retention_days" integer DEFAULT 7 NOT NULL,
    "wal_retention_days" integer DEFAULT 7 NOT NULL,
    "last_archive_at" timestamp with time zone,
    "last_archive_failure" text,
    "last_base_backup_at" timestamp with time zone,
    "last_restore_at" timestamp with time zone,
    "oldest_recoverable_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "platform_pitr_config_key_check" CHECK ("config_key" = 'default'),
    CONSTRAINT "platform_pitr_config_status_check" CHECK ("status" IN ('disabled', 'active', 'degraded', 'failed')),
    CONSTRAINT "platform_pitr_config_archive_volume_check" CHECK (char_length("archive_volume") BETWEEN 1 AND 128),
    CONSTRAINT "platform_pitr_config_archive_destination_check" CHECK (char_length("archive_destination") BETWEEN 1 AND 200),
    CONSTRAINT "platform_pitr_config_intervals_check" CHECK ("base_interval_seconds" > 0 AND "base_retention_days" >= 1 AND "wal_retention_days" >= 1)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "platform_pitr_config_key_uidx"
    ON "platform_pitr_config" ("config_key");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "platform_base_backups" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "status" text DEFAULT 'running' NOT NULL,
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
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "platform_base_backups_status_check" CHECK ("status" IN ('running', 'completed', 'failed', 'pruned')),
    CONSTRAINT "platform_base_backups_timeline_check" CHECK ("timeline" IS NULL OR "timeline" >= 0),
    CONSTRAINT "platform_base_backups_size_check" CHECK ("size_bytes" >= 0),
    CONSTRAINT "platform_base_backups_storage_key_check" CHECK (char_length("storage_key") BETWEEN 1 AND 256),
    CONSTRAINT "platform_base_backups_archive_volume_check" CHECK (char_length("archive_volume") BETWEEN 1 AND 128)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "platform_base_backups_storage_uidx"
    ON "platform_base_backups" ("storage_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "platform_base_backups_started_idx"
    ON "platform_base_backups" ("started_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "platform_wal_segments" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "timeline" integer NOT NULL,
    "segment" text NOT NULL,
    "start_lsn" text NOT NULL,
    "end_lsn" text NOT NULL,
    "status" text DEFAULT 'archived' NOT NULL,
    "size_bytes" bigint DEFAULT 0 NOT NULL,
    "archived_at" timestamp with time zone,
    "pruned_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "platform_wal_segments_timeline_check" CHECK ("timeline" >= 0),
    CONSTRAINT "platform_wal_segments_segment_check" CHECK ("segment" ~ '^[0-9A-F]{24}$'),
    CONSTRAINT "platform_wal_segments_status_check" CHECK ("status" IN ('archived', 'missing', 'pruned')),
    CONSTRAINT "platform_wal_segments_size_check" CHECK ("size_bytes" >= 0)
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "platform_wal_segments_timeline_segment_uidx"
    ON "platform_wal_segments" ("timeline", "segment");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "platform_wal_segments_archived_idx"
    ON "platform_wal_segments" ("archived_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "platform_restore_points" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "status" text DEFAULT 'planned' NOT NULL,
    "target_time" timestamp with time zone NOT NULL,
    "base_backup_id" uuid,
    "plan" jsonb,
    "verification" jsonb,
    "cutover" jsonb,
    "refusal_code" text,
    "refusal_dependency" text,
    "refusal_manual_path" text,
    "refusal_reason" text,
    "recovered_volume" text,
    "previous_volume" text,
    "timeline" integer,
    "system_identifier" text,
    "actor" text,
    "confirmed_by" text,
    "requested_at" timestamp with time zone DEFAULT now() NOT NULL,
    "verified_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "rolled_back_at" timestamp with time zone,
    "error" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "platform_restore_points_status_check" CHECK ("status" IN ('planned', 'verified', 'completed', 'failed', 'rolled_back')),
    CONSTRAINT "platform_restore_points_timeline_check" CHECK ("timeline" IS NULL OR "timeline" >= 0),
    CONSTRAINT "platform_restore_points_plan_object_check" CHECK ("plan" IS NULL OR jsonb_typeof("plan") = 'object'),
    CONSTRAINT "platform_restore_points_verification_object_check" CHECK ("verification" IS NULL OR jsonb_typeof("verification") = 'object'),
    CONSTRAINT "platform_restore_points_cutover_object_check" CHECK ("cutover" IS NULL OR jsonb_typeof("cutover") = 'object'),
    CONSTRAINT "platform_restore_points_base_backup_id_fk"
        FOREIGN KEY ("base_backup_id") REFERENCES "platform_base_backups"("id") ON DELETE SET NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "platform_restore_points_requested_idx"
    ON "platform_restore_points" ("requested_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "platform_restore_points_status_idx"
    ON "platform_restore_points" ("status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "platform_pitr_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "kind" text NOT NULL,
    "outcome" text NOT NULL,
    "actor" text,
    "restore_point_id" uuid,
    "message" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "platform_pitr_events_kind_check" CHECK ("kind" IN ('configure', 'archive_sync', 'retention', 'plan', 'verify', 'cutover')),
    CONSTRAINT "platform_pitr_events_outcome_check" CHECK ("outcome" IN ('succeeded', 'refused', 'failed')),
    CONSTRAINT "platform_pitr_events_message_check" CHECK (char_length("message") BETWEEN 1 AND 1024),
    CONSTRAINT "platform_pitr_events_restore_point_id_fk"
        FOREIGN KEY ("restore_point_id") REFERENCES "platform_restore_points"("id") ON DELETE SET NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "platform_pitr_events_created_idx"
    ON "platform_pitr_events" ("created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "platform_pitr_events_restore_idx"
    ON "platform_pitr_events" ("restore_point_id");
--> statement-breakpoint
