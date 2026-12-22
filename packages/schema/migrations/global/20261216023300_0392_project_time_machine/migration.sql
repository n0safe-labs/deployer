-- 0392_project_time_machine.sql
-- I05-5: project-wide time machine — persisted project snapshots and restore points.
--
-- Idempotent on purpose: every object is created conditionally so a restored
-- volume that kept the DDL but lost the migration journal can re-run safely.

CREATE TABLE IF NOT EXISTS "project_config_snapshots" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "captured_at" timestamp with time zone DEFAULT now() NOT NULL,
    "source" text DEFAULT 'manual' NOT NULL,
    "snapshot" jsonb NOT NULL,
    "snapshot_hash" text NOT NULL,
    "parent_snapshot_id" uuid,
    "actor_id" text,
    "note" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "project_config_snapshots_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE restrict,
    CONSTRAINT "project_config_snapshots_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade,
    CONSTRAINT "project_config_snapshots_parent_snapshot_id_project_config_snapshots_id_fk"
        FOREIGN KEY ("parent_snapshot_id") REFERENCES "project_config_snapshots"("id") ON DELETE set null,
    CONSTRAINT "project_config_snapshots_source_check"
        CHECK ("source" IN ('manual', 'scheduled', 'config_write', 'restore', 'pre_restore'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "project_config_snapshots_org_project_idx"
    ON "project_config_snapshots" ("organization_id", "project_id", "captured_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "project_config_snapshots_project_captured_idx"
    ON "project_config_snapshots" ("project_id", "captured_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "project_config_restore_points" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "project_id" uuid NOT NULL,
    "snapshot_id" uuid NOT NULL,
    "pre_restore_snapshot_id" uuid,
    "target_time" timestamp with time zone NOT NULL,
    "status" text DEFAULT 'planned' NOT NULL,
    "target_hash" text,
    "plan" jsonb,
    "preview" jsonb,
    "applied" jsonb,
    "verification" jsonb,
    "refusal_code" text,
    "refusal_reason" text,
    "error" text,
    "requested_by" text NOT NULL,
    "confirmed_by" text,
    "started_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "project_config_restore_points_organization_id_organization_id_fk"
        FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE restrict,
    CONSTRAINT "project_config_restore_points_project_id_projects_id_fk"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade,
    CONSTRAINT "project_config_restore_points_snapshot_id_project_config_snapshots_id_fk"
        FOREIGN KEY ("snapshot_id") REFERENCES "project_config_snapshots"("id") ON DELETE restrict,
    CONSTRAINT "project_config_restore_points_pre_restore_snapshot_id_project_config_snapshots_id_fk"
        FOREIGN KEY ("pre_restore_snapshot_id") REFERENCES "project_config_snapshots"("id") ON DELETE set null,
    CONSTRAINT "project_config_restore_points_status_check"
        CHECK ("status" IN ('planned', 'previewed', 'running', 'completed', 'failed', 'rolled_back'))
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "project_config_restore_points_org_project_idx"
    ON "project_config_restore_points" ("organization_id", "project_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "project_config_restore_points_project_status_idx"
    ON "project_config_restore_points" ("project_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "project_config_restore_points_snapshot_idx"
    ON "project_config_restore_points" ("snapshot_id");
