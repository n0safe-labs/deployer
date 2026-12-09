-- 0132_region_failover_decisions.sql
-- B05: the multi-region failover decision ledger.
--
-- One row per PLANNED or REFUSED region move. The row is evidence, not a
-- command: nothing in the platform executes a workload move from this table.
-- `status = 'executed'` is written only after an operator follows the DR
-- runbook and observes the workload in the target region.
--
-- `environment_id` / `project_id` are nullable and have NO foreign key: the
-- environments and projects tables belong to the project service, and a
-- ledger row must survive the deletion of the scope it describes.
--
-- `policy` keeps the planner input, so a refusal can be reproduced later
-- (which regions were requested, which were available, whether failover was
-- allowed, and the replica count).
CREATE TABLE IF NOT EXISTS "region_failover_decisions" (
    "id"             uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "environment_id" uuid,
    "project_id"     uuid,
    "from_region"    text NOT NULL,
    "to_region"      text,
    "status"         text NOT NULL,
    "code"           text,
    "reason"         text,
    "policy"         jsonb DEFAULT '{}'::jsonb NOT NULL,
    "decided_at"     timestamp with time zone DEFAULT now() NOT NULL,
    "created_at"     timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "region_failover_decisions_status_check"
        CHECK ("status" IN ('planned', 'refused', 'executed', 'failed'))
);
--> statement-breakpoint

-- The console lists an environment's recent decisions newest first.
CREATE INDEX IF NOT EXISTS "region_failover_decisions_environment_decided_idx"
    ON "region_failover_decisions" ("environment_id", "decided_at" DESC);
