-- 0122_release_policy_enforcement.sql
-- Release-policy enforcement: the trigger decision ledger.
--
-- The existing deployment-rule `trigger_state` records a summary, not what
-- happened to each delivery. This append-only table records every trigger
-- outcome — no source, source produced nothing, deployment queued, dispatch
-- failed — with the real deployment id. It deliberately has NO foreign keys:
-- the ledger must survive the service or deployment it names being deleted.
--
-- Idempotent like 0117/0118: a restored volume or a manual `db:push` can leave
-- the DDL in place without the journal, so every object is conditional.

CREATE TABLE IF NOT EXISTS "deployment_trigger_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "provider" text NOT NULL,
    "event_name" text NOT NULL,
    "delivery_id" text,
    "source_id" text,
    "service_id" uuid,
    "ref" text,
    "decision" text NOT NULL,
    "reason" text,
    "deployment_id" uuid,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "deployment_trigger_events_created_idx"
    ON "deployment_trigger_events" ("created_at");
CREATE INDEX IF NOT EXISTS "deployment_trigger_events_service_idx"
    ON "deployment_trigger_events" ("service_id");
CREATE INDEX IF NOT EXISTS "deployment_trigger_events_delivery_idx"
    ON "deployment_trigger_events" ("delivery_id");
