-- 0310_database_engine_parity_backup_destination.sql
-- G09 F3/F4: persist the engine a database branch was created on and the
-- last observed local backup destination configuration per managed database.
-- Hand-written and idempotent on a restored volume.

ALTER TABLE "database_branches"
    ADD COLUMN IF NOT EXISTS "engine" text DEFAULT 'postgres' NOT NULL;
--> statement-breakpoint

ALTER TABLE "database_branches"
    DROP CONSTRAINT IF EXISTS "database_branches_engine_check";
--> statement-breakpoint

ALTER TABLE "database_branches"
    ADD CONSTRAINT "database_branches_engine_check"
    CHECK ("engine" IN ('postgres', 'mysql', 'mariadb', 'mongodb', 'redis'));
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "database_backup_destination_states" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "database_id" uuid NOT NULL,
    "local_configured" boolean DEFAULT false NOT NULL,
    "local_root" text,
    "reason" text,
    "checked_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "database_backup_destination_states_database_id_fk"
        FOREIGN KEY ("database_id") REFERENCES "managed_databases"("id")
        ON DELETE CASCADE ON UPDATE NO ACTION
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "database_backup_destination_states_database_uidx"
    ON "database_backup_destination_states" ("database_id");
