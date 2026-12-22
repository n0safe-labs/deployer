-- 0401_island_mode_transitions.sql
-- I07 F4: partition-tolerant island mode transition ledger.
--
-- One row records each observed state change for a node (connected, degraded or
-- islanded) with roster/reachable peer counts, optional quorum requirement,
-- bounded reason and redacted details (stale peers / partition class). Unknown
-- is never persisted: an unreadable or empty roster is refused, not recorded
-- as a healthy state. Every statement is idempotent so a restored volume that
-- kept the DDL can re-run this migration safely.

CREATE TABLE IF NOT EXISTS "island_mode_transitions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "node_id" text NOT NULL,
    "state" text NOT NULL,
    "previous_state" text,
    "roster_peer_count" integer NOT NULL,
    "reachable_peer_count" integer NOT NULL,
    "quorum_required" integer,
    "reason" text NOT NULL,
    "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "observed_at" timestamptz DEFAULT now() NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "island_mode_transitions_state_check"
        CHECK ("state" IN ('connected', 'degraded', 'islanded')),
    CONSTRAINT "island_mode_transitions_previous_state_check"
        CHECK ("previous_state" IS NULL OR "previous_state" IN ('connected', 'degraded', 'islanded')),
    CONSTRAINT "island_mode_transitions_roster_peer_count_check"
        CHECK ("roster_peer_count" >= 0),
    CONSTRAINT "island_mode_transitions_reachable_peer_count_check"
        CHECK ("reachable_peer_count" >= 0),
    CONSTRAINT "island_mode_transitions_quorum_required_check"
        CHECK ("quorum_required" IS NULL OR "quorum_required" >= 0),
    CONSTRAINT "island_mode_transitions_organization_id_check"
        CHECK (char_length("organization_id") BETWEEN 1 AND 64),
    CONSTRAINT "island_mode_transitions_node_id_check"
        CHECK (char_length("node_id") BETWEEN 1 AND 200),
    CONSTRAINT "island_mode_transitions_reason_check"
        CHECK (char_length("reason") BETWEEN 1 AND 1000),
    CONSTRAINT "island_mode_transitions_details_check"
        CHECK (jsonb_typeof("details") = 'object' AND pg_column_size("details") <= 32768)
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "island_mode_transitions_org_node_observed_idx"
    ON "island_mode_transitions" ("organization_id", "node_id", "observed_at");
--> statement-breakpoint
