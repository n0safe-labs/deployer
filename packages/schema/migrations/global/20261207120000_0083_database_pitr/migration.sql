-- 0083_database_pitr.sql
-- Point-in-time recovery metadata for platform-managed Postgres databases
-- (docs/architecture/44-postgres-pitr-ha.md, phases 1–2).
--
-- A SNAPSHOT IS NOT A BASE BACKUP. The existing database_backup_executions table
-- records logical dumps; these tables record a physical timeline (a base backup
-- plus the WAL segments that follow it) and must never be mixed by a restore.
--
-- No credential is stored here. `archive_destination` is an operator-facing
-- label (`local-volume`); a WAL segment's file name is its archive reference.

CREATE TABLE IF NOT EXISTS "database_pitr_config" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "database_id" uuid NOT NULL REFERENCES "managed_databases"("id") ON DELETE CASCADE,
    "enabled" boolean DEFAULT false NOT NULL,
    "status" text DEFAULT 'disabled' NOT NULL,
    "archive_volume" text NOT NULL,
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
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- One PITR row per managed database. Enabling is an upsert on this key, so a
-- retried enable cannot create a second archive policy.
CREATE UNIQUE INDEX IF NOT EXISTS "database_pitr_config_database_uidx"
    ON "database_pitr_config" ("database_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "database_base_backups" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "database_id" uuid NOT NULL REFERENCES "managed_databases"("id") ON DELETE CASCADE,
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
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- A base backup's storage key is generated (`base/<uuid>`), so a retried
-- insert cannot overwrite another backup's directory.
CREATE UNIQUE INDEX IF NOT EXISTS "database_base_backups_storage_uidx"
    ON "database_base_backups" ("database_id", "storage_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_base_backups_database_started_idx"
    ON "database_base_backups" ("database_id", "started_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "database_wal_segments" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "database_id" uuid NOT NULL REFERENCES "managed_databases"("id") ON DELETE CASCADE,
    "timeline" integer NOT NULL,
    "segment" text NOT NULL,
    "start_lsn" text NOT NULL,
    "end_lsn" text NOT NULL,
    "status" text DEFAULT 'archived' NOT NULL,
    "size_bytes" bigint DEFAULT 0 NOT NULL,
    "archived_at" timestamp with time zone,
    "pruned_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- The archive scanner upserts on (database, timeline, segment): a replayed scan
-- updates the row instead of duplicating a segment. A pruned segment that
-- reappears is restored to `archived` by the same upsert.
CREATE UNIQUE INDEX IF NOT EXISTS "database_wal_segments_timeline_segment_uidx"
    ON "database_wal_segments" ("database_id", "timeline", "segment");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_wal_segments_database_archived_idx"
    ON "database_wal_segments" ("database_id", "archived_at");
--> statement-breakpoint

-- The audit record for a restore request. `plan` and `verification` are the
-- resolved values an operator can inspect; neither contains a credential.
CREATE TABLE IF NOT EXISTS "database_restore_points" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "database_id" uuid NOT NULL REFERENCES "managed_databases"("id") ON DELETE CASCADE,
    "status" text DEFAULT 'planned' NOT NULL,
    "target_time" timestamp with time zone NOT NULL,
    "base_backup_id" uuid REFERENCES "database_base_backups"("id") ON DELETE SET NULL,
    "plan" jsonb,
    "verification" jsonb,
    "error" text,
    "requested_at" timestamp with time zone DEFAULT now() NOT NULL,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
