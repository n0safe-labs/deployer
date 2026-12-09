-- 0133_kubernetes_clusters.sql
-- B05: a registry of Kubernetes clusters the runtime can deploy to.
--
-- One row per cluster connection. `token` and `ca_cert` are `encryptedText`
-- columns: the codec seals them on write and opens them only in the internal
-- credential read; no read model of this table carries either value.
--
-- `auth_mode = 'service-account'` rows carry no token: the runner reads the
-- mounted service-account token/CA when it resolves the cluster. `token` rows
-- must carry a token, which the CHECK below enforces as well as the service.
--
-- `default_cluster` has a PARTIAL unique index, so at most one row can be the
-- default. `status` is the last probe result (`pending` before the first
-- probe, `disabled` when an operator parks the entry); it is never a claim that
-- a deploy reached the cluster.
CREATE TABLE IF NOT EXISTS "kubernetes_clusters" (
    "id"                uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "name"              text NOT NULL,
    "api_url"           text NOT NULL,
    "namespace"         text DEFAULT 'default' NOT NULL,
    "auth_mode"         text DEFAULT 'token' NOT NULL,
    "token"             text,
    "ca_cert"           text,
    "route_base_url"    text,
    "ingress_class"     text,
    "gateway_name"      text,
    "gateway_namespace" text,
    "storage_class"     text,
    "default_cluster"   boolean DEFAULT false NOT NULL,
    "status"            text DEFAULT 'pending' NOT NULL,
    "last_error"        text,
    "last_checked_at"   timestamp with time zone,
    "created_at"        timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at"        timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "kubernetes_clusters_auth_mode_check"
        CHECK ("auth_mode" IN ('token', 'service-account')),
    CONSTRAINT "kubernetes_clusters_status_check"
        CHECK ("status" IN ('pending', 'ready', 'unreachable', 'disabled')),
    CONSTRAINT "kubernetes_clusters_token_mode_check"
        CHECK ("auth_mode" <> 'token' OR "token" IS NOT NULL)
);

-- The operator-facing name is unique: a cluster is referenced by id, but a
-- duplicate name would make the registry ambiguous to a human.
CREATE UNIQUE INDEX IF NOT EXISTS "kubernetes_clusters_name_unique"
    ON "kubernetes_clusters" ("name");

-- At most one default cluster. The partial predicate keeps every non-default
-- row out of the index, so `false` is not a unique value.
CREATE UNIQUE INDEX IF NOT EXISTS "kubernetes_clusters_default_unique"
    ON "kubernetes_clusters" ("default_cluster")
    WHERE "default_cluster" = true;

-- Probe/list screens filter by status.
CREATE INDEX IF NOT EXISTS "kubernetes_clusters_status_idx"
    ON "kubernetes_clusters" ("status");
