-- 0127_traffic_policy_reports.sql
-- B03: persist what the ingress can actually enforce per environment, scope
-- and runtime, and why a mutual-TLS request was refused. This is a REPORT:
-- Traefik reads its dynamic fragments, never this table.
--
-- `workload_identity = 'edge-mtls'` means only the client→Traefik leg is
-- authenticated; it is NOT a mutual-TLS success. `workload-mtls` is the
-- strongest workload leg and may still miss the edge leg: read
-- `enforcement_state` and `reason` for the full answer.
--
-- group_id/service_id are semantic (no FK), mirroring the ingress tables: a
-- report may outlive a deleted scope and is not an enforcement input.
CREATE TABLE IF NOT EXISTS "traffic_policy_reports" (
    "id"                 uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "env_kind"           text NOT NULL,
    "scope_kind"         text NOT NULL,
    "group_id"           uuid,
    "service_id"         uuid,
    "runtime_kind"       text NOT NULL,
    "stance"             text NOT NULL,
    "mutual_tls"         boolean DEFAULT false NOT NULL,
    "ingress_enforced"   boolean DEFAULT false NOT NULL,
    "workload_identity"  text NOT NULL,
    "enforcement_state"  text NOT NULL,
    "reason"             text,
    "created_at"         timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"         timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "traffic_policy_reports_scope_kind_check"
        CHECK ("scope_kind" IN ('group', 'service')),
    CONSTRAINT "traffic_policy_reports_scope_target_check" CHECK (
        ("scope_kind" = 'group' AND "group_id" IS NOT NULL AND "service_id" IS NULL)
     OR ("scope_kind" = 'service' AND "service_id" IS NOT NULL)
    ),
    CONSTRAINT "traffic_policy_reports_runtime_kind_check"
        CHECK ("runtime_kind" IN ('docker', 'swarm', 'kubernetes', 'nomad', 'compose')),
    CONSTRAINT "traffic_policy_reports_stance_check"
        CHECK ("stance" IN ('allow-inside', 'deny-all')),
    CONSTRAINT "traffic_policy_reports_workload_identity_check"
        CHECK ("workload_identity" IN ('none', 'edge-mtls', 'workload-mtls', 'unsupported')),
    CONSTRAINT "traffic_policy_reports_enforcement_state_check"
        CHECK ("enforcement_state" IN ('enforced', 'partial', 'unsupported'))
);

CREATE INDEX IF NOT EXISTS "traffic_policy_reports_env_updated_idx"
    ON "traffic_policy_reports" ("env_kind", "updated_at");
CREATE INDEX IF NOT EXISTS "traffic_policy_reports_group_idx"
    ON "traffic_policy_reports" ("group_id");
CREATE INDEX IF NOT EXISTS "traffic_policy_reports_service_idx"
    ON "traffic_policy_reports" ("service_id");

-- Two partial unique indexes instead of NULLS NOT DISTINCT. The scoped key is
-- non-null by the scope_target check, and a group uuid can never collide with
-- a service uuid because only one scope-kind predicate matches a row.
CREATE UNIQUE INDEX IF NOT EXISTS "traffic_policy_reports_group_scope_uidx"
    ON "traffic_policy_reports" ("env_kind", "scope_kind", "group_id", "runtime_kind")
    WHERE "scope_kind" = 'group';
CREATE UNIQUE INDEX IF NOT EXISTS "traffic_policy_reports_service_scope_uidx"
    ON "traffic_policy_reports" ("env_kind", "scope_kind", "service_id", "runtime_kind")
    WHERE "scope_kind" = 'service';
