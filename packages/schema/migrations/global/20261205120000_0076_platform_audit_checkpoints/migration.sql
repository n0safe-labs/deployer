-- Retention checkpoints for the platform audit chain
-- (packages/nest/schema/src/global/platform/platform-audit-checkpoint.ts).
--
-- Retention deletes the oldest events; the first retained event then points at a
-- hash whose row is gone. A checkpoint records the last pruned row's id and hash
-- and is accepted as the chain anchor by audit.verify. checkpoint_hash covers the
-- cutoff, last pruned id/hash, count and previous checkpoint hash, so deleting or
-- editing a checkpoint is itself detectable.
CREATE TABLE IF NOT EXISTS "platform_audit_checkpoints" (
    "id" bigserial PRIMARY KEY,
    "cutoff" timestamp with time zone NOT NULL,
    "last_pruned_id" bigint NOT NULL,
    "last_pruned_hash" text NOT NULL,
    "pruned_count" bigint NOT NULL,
    "checkpoint_hash" text NOT NULL,
    "previous_checkpoint_hash" text,
    "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "platform_audit_checkpoints_hash_uniq"
    ON "platform_audit_checkpoints" ("checkpoint_hash");
CREATE INDEX IF NOT EXISTS "platform_audit_checkpoints_id_idx"
    ON "platform_audit_checkpoints" ("id");
CREATE INDEX IF NOT EXISTS "platform_audit_checkpoints_last_pruned_hash_idx"
    ON "platform_audit_checkpoints" ("last_pruned_hash");
