-- 0182_openapi_snapshots.sql
-- D02: persisted, versioned snapshots of the BFF's served OpenAPI document.
--
-- ── WHY A TABLE FOR A GENERATED DOCUMENT ─────────────────────────────────────
-- The document is rebuilt from the composed contract at every process start,
-- so storage is never needed to SERVE it. What a rebuild cannot answer is
-- historical: what did the API promise at publication version `v1`, and has
-- the surface changed since a consumer pinned it? One row per distinct
-- document answers that — diffing deployments, auditing a client generated
-- against an older surface, proving a route existed when it was pinned.
--
-- ── WHY (version, content_hash) IS UNIQUE ────────────────────────────────────
-- The content hash is a canonical sha256 of the document (computed by the
-- generator's snapshot builder, the same hash the checked-in artifact at
-- `apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json` carries). Identical
-- contract regeneration therefore inserts nothing, and `id` — derived from
-- version + hash by the writer, never random — makes re-persisting a no-op
-- by primary key as well. `generator_version` keeps which generator built
-- each snapshot auditable when the toolchain moves.
--
-- ── WHY IDEMPOTENT DDL ───────────────────────────────────────────────────────
-- `IF NOT EXISTS` on both statements: a restore that already carries the
-- table (or a re-applied migration) keeps every stored snapshot — history
-- is the point of the table, and re-running DDL must never erase it.

CREATE TABLE IF NOT EXISTS "openapi_snapshots" (
    "id" text PRIMARY KEY NOT NULL,
    "version" text NOT NULL,
    "content_hash" text NOT NULL,
    "document" jsonb NOT NULL,
    "generator_version" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "openapi_snapshots_version_content_hash_idx"
    ON "openapi_snapshots" ("version", "content_hash");
