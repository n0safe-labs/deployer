-- 0400_dr_replication.sql
-- I07 F3: Mesh-replicated DR manifests, shard replicas, repair jobs, restore
-- attestations and threshold recovery kits. Share material is sealed in
-- "share_sealed" (encryptedText -> text); no plaintext secret columns.
-- Idempotent for restored volumes.

CREATE TABLE IF NOT EXISTS "dr_snapshot_manifests" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "snapshot_id" text NOT NULL,
    "source_node_id" text NOT NULL,
    "manifest" jsonb NOT NULL,
    "manifest_hash" text NOT NULL,
    "signature" text NOT NULL,
    "signer_key_id" text NOT NULL,
    "signer_public_key" text NOT NULL,
    "roster_setting_key" text,
    "status" text DEFAULT 'active' NOT NULL,
    "created_by" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "dr_snapshot_manifests_organization_id_check"
        CHECK (char_length("organization_id") >= 1 AND char_length("organization_id") <= 200),
    CONSTRAINT "dr_snapshot_manifests_snapshot_id_check"
        CHECK (char_length("snapshot_id") >= 1 AND char_length("snapshot_id") <= 200),
    CONSTRAINT "dr_snapshot_manifests_source_node_id_check"
        CHECK (char_length("source_node_id") >= 1 AND char_length("source_node_id") <= 200),
    CONSTRAINT "dr_snapshot_manifests_manifest_check"
        CHECK (jsonb_typeof("manifest") = 'object' AND pg_column_size("manifest") <= 1048576),
    CONSTRAINT "dr_snapshot_manifests_manifest_hash_check"
        CHECK ("manifest_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "dr_snapshot_manifests_signature_check"
        CHECK (char_length("signature") >= 1 AND char_length("signature") <= 2048),
    CONSTRAINT "dr_snapshot_manifests_signer_key_id_check"
        CHECK (char_length("signer_key_id") >= 1 AND char_length("signer_key_id") <= 200),
    CONSTRAINT "dr_snapshot_manifests_signer_public_key_check"
        CHECK (char_length("signer_public_key") >= 1 AND char_length("signer_public_key") <= 4096),
    CONSTRAINT "dr_snapshot_manifests_roster_setting_key_check"
        CHECK ("roster_setting_key" IS NULL OR (char_length("roster_setting_key") >= 1 AND char_length("roster_setting_key") <= 300)),
    CONSTRAINT "dr_snapshot_manifests_status_check"
        CHECK ("status" IN ('active', 'superseded', 'revoked')),
    CONSTRAINT "dr_snapshot_manifests_created_by_check"
        CHECK ("created_by" IS NULL OR char_length("created_by") <= 200),
    CONSTRAINT "dr_snapshot_manifests_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dr_snapshot_manifests_org_snapshot_uidx"
    ON "dr_snapshot_manifests" ("organization_id", "snapshot_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dr_snapshot_manifests_org_status_idx"
    ON "dr_snapshot_manifests" ("organization_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dr_shard_replicas" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "manifest_id" uuid NOT NULL,
    "shard_index" integer NOT NULL,
    "total_shards" integer NOT NULL,
    "peer_node_id" text NOT NULL,
    "checksum" text NOT NULL,
    "size_bytes" bigint NOT NULL,
    "status" text DEFAULT 'pending' NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "last_verified_at" timestamptz,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "dr_shard_replicas_organization_id_check"
        CHECK (char_length("organization_id") >= 1 AND char_length("organization_id") <= 200),
    CONSTRAINT "dr_shard_replicas_shard_index_check"
        CHECK ("shard_index" >= 0),
    CONSTRAINT "dr_shard_replicas_shard_range_check"
        CHECK ("shard_index" < "total_shards"),
    CONSTRAINT "dr_shard_replicas_total_shards_check"
        CHECK ("total_shards" > 0),
    CONSTRAINT "dr_shard_replicas_peer_node_id_check"
        CHECK (char_length("peer_node_id") >= 1 AND char_length("peer_node_id") <= 200),
    CONSTRAINT "dr_shard_replicas_checksum_check"
        CHECK ("checksum" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "dr_shard_replicas_size_bytes_check"
        CHECK ("size_bytes" >= 0),
    CONSTRAINT "dr_shard_replicas_status_check"
        CHECK ("status" IN ('pending', 'stored', 'missing', 'corrupt', 'repairing')),
    CONSTRAINT "dr_shard_replicas_attempts_check"
        CHECK ("attempts" >= 0),
    CONSTRAINT "dr_shard_replicas_manifest_id_fk"
        FOREIGN KEY ("manifest_id") REFERENCES "dr_snapshot_manifests"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dr_shard_replicas_manifest_shard_peer_uidx"
    ON "dr_shard_replicas" ("manifest_id", "shard_index", "peer_node_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dr_shard_replicas_manifest_status_idx"
    ON "dr_shard_replicas" ("manifest_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dr_repair_jobs" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "manifest_id" uuid NOT NULL,
    "shard_index" integer NOT NULL,
    "source_peer_id" text,
    "target_peer_id" text NOT NULL,
    "status" text DEFAULT 'queued' NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "last_error" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "dr_repair_jobs_organization_id_check"
        CHECK (char_length("organization_id") >= 1 AND char_length("organization_id") <= 200),
    CONSTRAINT "dr_repair_jobs_shard_index_check"
        CHECK ("shard_index" >= 0),
    CONSTRAINT "dr_repair_jobs_source_peer_id_check"
        CHECK ("source_peer_id" IS NULL OR (char_length("source_peer_id") >= 1 AND char_length("source_peer_id") <= 200)),
    CONSTRAINT "dr_repair_jobs_target_peer_id_check"
        CHECK (char_length("target_peer_id") >= 1 AND char_length("target_peer_id") <= 200),
    CONSTRAINT "dr_repair_jobs_status_check"
        CHECK ("status" IN ('queued', 'running', 'completed', 'failed')),
    CONSTRAINT "dr_repair_jobs_attempts_check"
        CHECK ("attempts" >= 0),
    CONSTRAINT "dr_repair_jobs_last_error_check"
        CHECK ("last_error" IS NULL OR char_length("last_error") <= 2000),
    CONSTRAINT "dr_repair_jobs_row_version_check"
        CHECK ("row_version" >= 1),
    CONSTRAINT "dr_repair_jobs_manifest_id_fk"
        FOREIGN KEY ("manifest_id") REFERENCES "dr_snapshot_manifests"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dr_repair_jobs_manifest_status_idx"
    ON "dr_repair_jobs" ("manifest_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dr_repair_jobs_org_created_idx"
    ON "dr_repair_jobs" ("organization_id", "created_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dr_restore_attestations" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "manifest_id" uuid NOT NULL,
    "restore_node_id" text NOT NULL,
    "drill_id" text,
    "status" text NOT NULL,
    "attestation" jsonb NOT NULL,
    "attestation_hash" text NOT NULL,
    "signature" text NOT NULL,
    "signer_key_id" text NOT NULL,
    "signer_public_key" text NOT NULL,
    "verified" boolean DEFAULT false NOT NULL,
    "verified_at" timestamptz,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "dr_restore_attestations_organization_id_check"
        CHECK (char_length("organization_id") >= 1 AND char_length("organization_id") <= 200),
    CONSTRAINT "dr_restore_attestations_restore_node_id_check"
        CHECK (char_length("restore_node_id") >= 1 AND char_length("restore_node_id") <= 200),
    CONSTRAINT "dr_restore_attestations_drill_id_check"
        CHECK ("drill_id" IS NULL OR (char_length("drill_id") >= 1 AND char_length("drill_id") <= 200)),
    CONSTRAINT "dr_restore_attestations_status_check"
        CHECK ("status" IN ('passed', 'failed')),
    CONSTRAINT "dr_restore_attestations_attestation_check"
        CHECK (jsonb_typeof("attestation") = 'object' AND pg_column_size("attestation") <= 131072),
    CONSTRAINT "dr_restore_attestations_attestation_hash_check"
        CHECK ("attestation_hash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "dr_restore_attestations_signature_check"
        CHECK (char_length("signature") >= 1 AND char_length("signature") <= 2048),
    CONSTRAINT "dr_restore_attestations_signer_key_id_check"
        CHECK (char_length("signer_key_id") >= 1 AND char_length("signer_key_id") <= 200),
    CONSTRAINT "dr_restore_attestations_signer_public_key_check"
        CHECK (char_length("signer_public_key") >= 1 AND char_length("signer_public_key") <= 4096),
    CONSTRAINT "dr_restore_attestations_manifest_id_fk"
        FOREIGN KEY ("manifest_id") REFERENCES "dr_snapshot_manifests"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dr_restore_attestations_manifest_created_idx"
    ON "dr_restore_attestations" ("manifest_id", "created_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dr_recovery_kits" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "kit_id" text NOT NULL,
    "threshold" integer NOT NULL,
    "total_shares" integer NOT NULL,
    "secret_fingerprint" text NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "created_by" text,
    "row_version" integer DEFAULT 1 NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "dr_recovery_kits_organization_id_check"
        CHECK (char_length("organization_id") >= 1 AND char_length("organization_id") <= 200),
    CONSTRAINT "dr_recovery_kits_kit_id_check"
        CHECK (char_length("kit_id") >= 1 AND char_length("kit_id") <= 200),
    CONSTRAINT "dr_recovery_kits_threshold_check"
        CHECK ("threshold" >= 2),
    CONSTRAINT "dr_recovery_kits_total_shares_check"
        CHECK ("total_shares" >= "threshold" AND "total_shares" <= 255),
    CONSTRAINT "dr_recovery_kits_secret_fingerprint_check"
        CHECK ("secret_fingerprint" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "dr_recovery_kits_status_check"
        CHECK ("status" IN ('active', 'revoked')),
    CONSTRAINT "dr_recovery_kits_created_by_check"
        CHECK ("created_by" IS NULL OR char_length("created_by") <= 200),
    CONSTRAINT "dr_recovery_kits_row_version_check"
        CHECK ("row_version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dr_recovery_kits_org_kit_uidx"
    ON "dr_recovery_kits" ("organization_id", "kit_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dr_recovery_kits_org_status_idx"
    ON "dr_recovery_kits" ("organization_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dr_recovery_shares" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    "organization_id" text NOT NULL,
    "kit_id" uuid NOT NULL,
    "share_index" integer NOT NULL,
    "custodian" text NOT NULL,
    "share_sealed" text NOT NULL,
    "share_checksum" text NOT NULL,
    "status" text DEFAULT 'active' NOT NULL,
    "collected_at" timestamptz,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT "dr_recovery_shares_organization_id_check"
        CHECK (char_length("organization_id") >= 1 AND char_length("organization_id") <= 200),
    CONSTRAINT "dr_recovery_shares_share_index_check"
        CHECK ("share_index" >= 0),
    CONSTRAINT "dr_recovery_shares_custodian_check"
        CHECK (char_length("custodian") >= 1 AND char_length("custodian") <= 200),
    CONSTRAINT "dr_recovery_shares_share_checksum_check"
        CHECK ("share_checksum" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "dr_recovery_shares_status_check"
        CHECK ("status" IN ('active', 'collected', 'revoked')),
    CONSTRAINT "dr_recovery_shares_kit_id_fk"
        FOREIGN KEY ("kit_id") REFERENCES "dr_recovery_kits"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dr_recovery_shares_kit_share_uidx"
    ON "dr_recovery_shares" ("kit_id", "share_index");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dr_recovery_shares_kit_status_idx"
    ON "dr_recovery_shares" ("kit_id", "status");
