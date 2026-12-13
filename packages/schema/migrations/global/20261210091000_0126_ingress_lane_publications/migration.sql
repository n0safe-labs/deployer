-- 0126_ingress_lane_publications.sql
-- B03 feature 2: the lane documents a publish actually serves.
--
-- `ingress_config_snapshots` stays the audit trail. This table is the dataplane: one active
-- document per (environment, lane), read by the shared Traefik dynamic-config builder and merged
-- behind the static platform routes. The partial unique index makes "one active document per
-- lane" a database invariant, not a convention; publishing a lane deactivates the old row and
-- inserts the new one in one transaction.

CREATE TABLE IF NOT EXISTS "ingress_lane_publications" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "env_kind" text NOT NULL,
    "lane" text NOT NULL,
    "hash" text NOT NULL,
    "document" jsonb NOT NULL,
    "reason" text NOT NULL,
    "actor" text,
    "active" boolean DEFAULT true NOT NULL,
    "published_at" timestamp with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "ingress_lane_publications_lane_check"
        CHECK ("lane" IN ('local', 'private', 'public'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "ingress_lane_publications_active_uq"
    ON "ingress_lane_publications" ("env_kind", "lane")
    WHERE "active";

CREATE INDEX IF NOT EXISTS "ingress_lane_publications_env_active_idx"
    ON "ingress_lane_publications" ("env_kind", "active");
