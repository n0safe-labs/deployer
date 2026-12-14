-- 0230_node_labels.sql
-- E08: the node label read-model copy. Writes go to the Swarm node first (the
-- engine is the scheduling truth); this column caches the read-back so the
-- fleet read model can show labels when the engine inventory is unavailable.
-- See packages/schema/src/global/fleet/cluster.ts, which declares the same columns.

ALTER TABLE "cluster_nodes" ADD COLUMN IF NOT EXISTS "labels" jsonb;
--> statement-breakpoint

ALTER TABLE "cluster_nodes" ADD COLUMN IF NOT EXISTS "labels_updated_at" timestamp;
