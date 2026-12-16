-- 0316_cloud_fleet_lifecycle.sql
-- G10 feature 4: cloud adoption, validation history, live task history and durable log attribution.
--
-- ── ADOPTION PROOF (cloud_servers) ──────────────────────────────────────────
-- An unowned provider server is adopted only with an operator-supplied proof label the provider
-- reports back. The hash is stored, never the raw proof; `reconcile` and `destroy` re-derive the
-- hash from the provider's labels/tags to decide ownership. The provider is not mutated.
--
-- ── VALIDATION HISTORY (cloud_account_validations) ──────────────────────────
-- Every credential probe is appended with a redacted detail; no token is ever stored here.
--
-- ── NODE ATTRIBUTION (runtime_logs) ─────────────────────────────────────────
-- Nullable on purpose: a runtime without a learned node identity stores NULL instead of inventing
-- an id. The index serves node-filtered reads.
--
-- ── LIVE TASK SOURCE (docker_task_history) ──────────────────────────────────
-- Existing rows stay NULL (`poll`); the Docker event recorder writes `docker-event` and polling
-- reconciliation writes `poll`.
--
-- ── IDEMPOTENCY ─────────────────────────────────────────────────────────────
-- Every object is created conditionally and the named constraint is dropped and re-added, so a
-- restored volume that kept the DDL but lost the migration journal can re-run this safely.

ALTER TABLE "cloud_servers"
    ADD COLUMN IF NOT EXISTS "adoption_proof_hash" text;
--> statement-breakpoint

ALTER TABLE "cloud_servers"
    ADD COLUMN IF NOT EXISTS "adopted_at" timestamp with time zone;
--> statement-breakpoint

ALTER TABLE "cloud_servers"
    ADD COLUMN IF NOT EXISTS "adopted_by" text;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "cloud_account_validations" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "account_id" uuid NOT NULL,
    "valid" boolean NOT NULL,
    "detail" text,
    "checked_at" timestamp with time zone DEFAULT now() NOT NULL,
    "actor_id" text,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "cloud_account_validations_pkey" PRIMARY KEY ("id")
);
--> statement-breakpoint

ALTER TABLE "cloud_account_validations"
    DROP CONSTRAINT IF EXISTS "cloud_account_validations_account_id_cloud_accounts_id_fk";
--> statement-breakpoint

ALTER TABLE "cloud_account_validations"
    ADD CONSTRAINT "cloud_account_validations_account_id_cloud_accounts_id_fk"
    FOREIGN KEY ("account_id") REFERENCES "cloud_accounts"("id")
    ON DELETE CASCADE ON UPDATE NO ACTION;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "cloud_account_validations_account_checked_idx"
    ON "cloud_account_validations" ("account_id", "checked_at");
--> statement-breakpoint

ALTER TABLE "runtime_logs"
    ADD COLUMN IF NOT EXISTS "node_id" text;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "runtime_logs_node_occurred_idx"
    ON "runtime_logs" ("node_id", "occurred_at");
--> statement-breakpoint

ALTER TABLE "docker_task_history"
    ADD COLUMN IF NOT EXISTS "source" text;
