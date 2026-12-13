-- 0084_database_ha.sql
-- Streaming-replication HA metadata for platform-managed Postgres databases
-- (docs/architecture/44-postgres-pitr-ha.md, phase 4).
--
-- A replica set is ONE row per managed database plus one row per member. It is
-- separate from the PITR tables on purpose: a WAL archive is a recovery
-- timeline, a replica member is a live copy. Nothing here stores a credential:
-- the replication role reuses the database's existing encrypted password and the
-- HBA file is a non-secret Swarm config.
--
-- `lease_epoch` is the fencing token. A promotion must present the epoch it
-- acquired; two supervisors cannot both decide they own the writable role.

CREATE TABLE IF NOT EXISTS "database_replica_sets" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "database_id" uuid NOT NULL REFERENCES "managed_databases"("id") ON DELETE CASCADE,
    "status" text DEFAULT 'disabled' NOT NULL,
    "topology" text DEFAULT 'single-node' NOT NULL,
    "endpoint" text NOT NULL,
    "standby_count" integer DEFAULT 1 NOT NULL,
    "auto_failover" boolean DEFAULT false NOT NULL,
    "lease_owner_member_id" text,
    "lease_epoch" integer DEFAULT 0 NOT NULL,
    "lease_expires_at" timestamp with time zone,
    "primary_member_id" uuid,
    "last_failover_at" timestamp with time zone,
    "last_error" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- One replica set per managed database. Enabling is an upsert on this key, so a
-- retried enable cannot create a second set fighting over the same primary.
CREATE UNIQUE INDEX IF NOT EXISTS "database_replica_sets_database_uidx"
    ON "database_replica_sets" ("database_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_replica_sets_status_idx"
    ON "database_replica_sets" ("status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "database_replica_members" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "replica_set_id" uuid NOT NULL REFERENCES "database_replica_sets"("id") ON DELETE CASCADE,
    "database_id" uuid NOT NULL REFERENCES "managed_databases"("id") ON DELETE CASCADE,
    "role" text DEFAULT 'standby' NOT NULL,
    "status" text DEFAULT 'provisioning' NOT NULL,
    "service_name" text NOT NULL,
    "volume_name" text NOT NULL,
    "endpoint" text NOT NULL,
    "node_id" text,
    "last_lsn" text,
    "replay_lsn" text,
    "lag_bytes" bigint DEFAULT 0 NOT NULL,
    "lag_seconds" integer DEFAULT 0 NOT NULL,
    "cloned_at" timestamp with time zone,
    "lease_epoch" integer DEFAULT 0 NOT NULL,
    "last_seen_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- A member's service name and data volume are both unique inside its replica
-- set: an upsert from a retried reconcile cannot create a second service or
-- mount one member's data into another.
CREATE UNIQUE INDEX IF NOT EXISTS "database_replica_members_service_uidx"
    ON "database_replica_members" ("replica_set_id", "service_name");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "database_replica_members_volume_uidx"
    ON "database_replica_members" ("replica_set_id", "volume_name");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_replica_members_database_idx"
    ON "database_replica_members" ("database_id");
--> statement-breakpoint

-- The audit row is written by the database domain, not the BFF chain, so a
-- promotion cannot succeed without its event being attempted in the same run.
CREATE TABLE IF NOT EXISTS "database_replica_set_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "replica_set_id" uuid NOT NULL REFERENCES "database_replica_sets"("id") ON DELETE CASCADE,
    "database_id" uuid NOT NULL REFERENCES "managed_databases"("id") ON DELETE CASCADE,
    "kind" text NOT NULL,
    "outcome" text NOT NULL,
    "actor" text,
    "epoch" integer DEFAULT 0 NOT NULL,
    "timeline" integer,
    "from_primary_member_id" uuid,
    "to_primary_member_id" uuid,
    "data_loss_bytes" bigint,
    "message" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_replica_set_events_database_created_idx"
    ON "database_replica_set_events" ("database_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "database_replica_set_events_set_created_idx"
    ON "database_replica_set_events" ("replica_set_id", "created_at");
