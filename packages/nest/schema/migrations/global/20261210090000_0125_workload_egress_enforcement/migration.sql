-- 0125_workload_egress_enforcement.sql
-- C10/B03: the host executor's record of what was enforced for one workload boundary.
-- One row per (chain, node): a redeploy or a reconcile tick updates it. `enforced` is written
-- only after the node agent read the kernel rules back, so the row is evidence, not intent.

CREATE TABLE IF NOT EXISTS "workload_egress_enforcements" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "deployment_id" uuid,
    "service_id" uuid,
    "project_id" uuid,
    "node_id" text NOT NULL,
    "chain" text NOT NULL,
    "mode" text NOT NULL,
    "state" text NOT NULL,
    "scope" text NOT NULL,
    "selector" jsonb,
    "detail" text,
    "applied_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "workload_egress_enforcements_mode_check"
        CHECK ("mode" IN ('platform', 'static', 'none')),
    CONSTRAINT "workload_egress_enforcements_state_check"
        CHECK ("state" IN ('pending', 'enforced', 'failed', 'unavailable')),
    CONSTRAINT "workload_egress_enforcements_scope_check"
        CHECK ("scope" IN ('tasks', 'boundary', 'none')),
    CONSTRAINT "workload_egress_enforcements_chain_check"
        CHECK ("chain" ~ '^DEPLOYER-EG-[0-9a-f]{8}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS "workload_egress_enforcements_chain_node_uidx"
    ON "workload_egress_enforcements" ("chain", "node_id");
CREATE INDEX IF NOT EXISTS "workload_egress_enforcements_deployment_idx"
    ON "workload_egress_enforcements" ("deployment_id");
CREATE INDEX IF NOT EXISTS "workload_egress_enforcements_service_idx"
    ON "workload_egress_enforcements" ("service_id");
CREATE INDEX IF NOT EXISTS "workload_egress_enforcements_project_idx"
    ON "workload_egress_enforcements" ("project_id");
CREATE INDEX IF NOT EXISTS "workload_egress_enforcements_state_idx"
    ON "workload_egress_enforcements" ("state");
CREATE INDEX IF NOT EXISTS "workload_egress_enforcements_applied_idx"
    ON "workload_egress_enforcements" ("applied_at");
