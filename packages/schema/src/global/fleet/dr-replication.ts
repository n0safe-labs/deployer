import { sql } from 'drizzle-orm'
import {
    bigint,
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { encryptedText } from '../../codecs/codec-registry'

/**
 * I07 F3: Mesh-replicated disaster recovery ledger.
 *
 * Six fleet-owned tables persist the DR evidence chain:
 *
 * - `dr_snapshot_manifests` — the signed snapshot manifest published to the
 *   roster (`roster_setting_key = dr.manifest.<snapshotId>`), pinned by its
 *   canonical SHA-256 hash and Ed25519 signer identity.
 * - `dr_shard_replicas` — per-shard placement on mesh peers with checksum and
 *   storage status (`pending`/`stored`/`missing`/`corrupt`/`repairing`).
 * - `dr_repair_jobs` — repair attempts from a healthy source peer to a target
 *   peer, with bounded last error and row version.
 * - `dr_restore_attestations` — signed restore statements for a fresh node,
 *   persisted after the statement/evidence verifies.
 * - `dr_recovery_kits` / `dr_recovery_shares` — Shamir threshold recovery kits.
 *   Share material is sealed through `encryptedText` (`share_sealed`); no
 *   plaintext share or raw recovery secret column exists.
 *
 * Manifests and attestations never store snapshot contents or credentials.
 */

export type DrManifestStatus = 'active' | 'superseded' | 'revoked'
export type DrShardStatus =
    'pending' | 'stored' | 'missing' | 'corrupt' | 'repairing'
export type DrRepairStatus = 'queued' | 'running' | 'completed' | 'failed'
export type DrRestoreStatus = 'passed' | 'failed'
export type DrRecoveryKitStatus = 'active' | 'revoked'
export type DrRecoveryShareStatus = 'active' | 'collected' | 'revoked'

export const drSnapshotManifests = pgTable(
    'dr_snapshot_manifests',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        snapshotId: text('snapshot_id').notNull(),
        sourceNodeId: text('source_node_id').notNull(),
        manifest: jsonb('manifest').$type<Record<string, unknown>>().notNull(),
        manifestHash: text('manifest_hash').notNull(),
        signature: text('signature').notNull(),
        signerKeyId: text('signer_key_id').notNull(),
        signerPublicKey: text('signer_public_key').notNull(),
        rosterSettingKey: text('roster_setting_key'),
        status: text('status')
            .$type<DrManifestStatus>()
            .notNull()
            .default('active'),
        createdBy: text('created_by'),
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('dr_snapshot_manifests_org_snapshot_uidx').on(
            table.organizationId,
            table.snapshotId
        ),
        index('dr_snapshot_manifests_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        check(
            'dr_snapshot_manifests_organization_id_check',
            sql`char_length(${table.organizationId}) >= 1 AND char_length(${table.organizationId}) <= 200`
        ),
        check(
            'dr_snapshot_manifests_snapshot_id_check',
            sql`char_length(${table.snapshotId}) >= 1 AND char_length(${table.snapshotId}) <= 200`
        ),
        check(
            'dr_snapshot_manifests_source_node_id_check',
            sql`char_length(${table.sourceNodeId}) >= 1 AND char_length(${table.sourceNodeId}) <= 200`
        ),
        check(
            'dr_snapshot_manifests_manifest_check',
            sql`jsonb_typeof(${table.manifest}) = 'object' AND pg_column_size(${table.manifest}) <= 1048576`
        ),
        check(
            'dr_snapshot_manifests_manifest_hash_check',
            sql`${table.manifestHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'dr_snapshot_manifests_signature_check',
            sql`char_length(${table.signature}) >= 1 AND char_length(${table.signature}) <= 2048`
        ),
        check(
            'dr_snapshot_manifests_signer_key_id_check',
            sql`char_length(${table.signerKeyId}) >= 1 AND char_length(${table.signerKeyId}) <= 200`
        ),
        check(
            'dr_snapshot_manifests_signer_public_key_check',
            sql`char_length(${table.signerPublicKey}) >= 1 AND char_length(${table.signerPublicKey}) <= 4096`
        ),
        check(
            'dr_snapshot_manifests_roster_setting_key_check',
            sql`${table.rosterSettingKey} IS NULL OR (char_length(${table.rosterSettingKey}) >= 1 AND char_length(${table.rosterSettingKey}) <= 300)`
        ),
        check(
            'dr_snapshot_manifests_status_check',
            sql`${table.status} IN ('active', 'superseded', 'revoked')`
        ),
        check(
            'dr_snapshot_manifests_created_by_check',
            sql`${table.createdBy} IS NULL OR char_length(${table.createdBy}) <= 200`
        ),
        check(
            'dr_snapshot_manifests_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const drShardReplicas = pgTable(
    'dr_shard_replicas',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        manifestId: uuid('manifest_id')
            .notNull()
            .references(() => drSnapshotManifests.id, { onDelete: 'cascade' }),
        shardIndex: integer('shard_index').notNull(),
        totalShards: integer('total_shards').notNull(),
        peerNodeId: text('peer_node_id').notNull(),
        checksum: text('checksum').notNull(),
        sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
        status: text('status')
            .$type<DrShardStatus>()
            .notNull()
            .default('pending'),
        attempts: integer('attempts').notNull().default(0),
        lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('dr_shard_replicas_manifest_shard_peer_uidx').on(
            table.manifestId,
            table.shardIndex,
            table.peerNodeId
        ),
        index('dr_shard_replicas_manifest_status_idx').on(
            table.manifestId,
            table.status
        ),
        check(
            'dr_shard_replicas_organization_id_check',
            sql`char_length(${table.organizationId}) >= 1 AND char_length(${table.organizationId}) <= 200`
        ),
        check(
            'dr_shard_replicas_shard_index_check',
            sql`${table.shardIndex} >= 0`
        ),
        check(
            'dr_shard_replicas_shard_range_check',
            sql`${table.shardIndex} < ${table.totalShards}`
        ),
        check(
            'dr_shard_replicas_total_shards_check',
            sql`${table.totalShards} > 0`
        ),
        check(
            'dr_shard_replicas_peer_node_id_check',
            sql`char_length(${table.peerNodeId}) >= 1 AND char_length(${table.peerNodeId}) <= 200`
        ),
        check(
            'dr_shard_replicas_checksum_check',
            sql`${table.checksum} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'dr_shard_replicas_size_bytes_check',
            sql`${table.sizeBytes} >= 0`
        ),
        check(
            'dr_shard_replicas_status_check',
            sql`${table.status} IN ('pending', 'stored', 'missing', 'corrupt', 'repairing')`
        ),
        check('dr_shard_replicas_attempts_check', sql`${table.attempts} >= 0`),
    ]
)

export const drRepairJobs = pgTable(
    'dr_repair_jobs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        manifestId: uuid('manifest_id')
            .notNull()
            .references(() => drSnapshotManifests.id, { onDelete: 'cascade' }),
        shardIndex: integer('shard_index').notNull(),
        sourcePeerId: text('source_peer_id'),
        targetPeerId: text('target_peer_id').notNull(),
        status: text('status')
            .$type<DrRepairStatus>()
            .notNull()
            .default('queued'),
        attempts: integer('attempts').notNull().default(0),
        lastError: text('last_error'),
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('dr_repair_jobs_manifest_status_idx').on(
            table.manifestId,
            table.status
        ),
        index('dr_repair_jobs_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        check(
            'dr_repair_jobs_organization_id_check',
            sql`char_length(${table.organizationId}) >= 1 AND char_length(${table.organizationId}) <= 200`
        ),
        check(
            'dr_repair_jobs_shard_index_check',
            sql`${table.shardIndex} >= 0`
        ),
        check(
            'dr_repair_jobs_source_peer_id_check',
            sql`${table.sourcePeerId} IS NULL OR (char_length(${table.sourcePeerId}) >= 1 AND char_length(${table.sourcePeerId}) <= 200)`
        ),
        check(
            'dr_repair_jobs_target_peer_id_check',
            sql`char_length(${table.targetPeerId}) >= 1 AND char_length(${table.targetPeerId}) <= 200`
        ),
        check(
            'dr_repair_jobs_status_check',
            sql`${table.status} IN ('queued', 'running', 'completed', 'failed')`
        ),
        check('dr_repair_jobs_attempts_check', sql`${table.attempts} >= 0`),
        check(
            'dr_repair_jobs_last_error_check',
            sql`${table.lastError} IS NULL OR char_length(${table.lastError}) <= 2000`
        ),
        check(
            'dr_repair_jobs_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const drRestoreAttestations = pgTable(
    'dr_restore_attestations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        manifestId: uuid('manifest_id')
            .notNull()
            .references(() => drSnapshotManifests.id, { onDelete: 'cascade' }),
        restoreNodeId: text('restore_node_id').notNull(),
        drillId: text('drill_id'),
        status: text('status').$type<DrRestoreStatus>().notNull(),
        attestation: jsonb('attestation')
            .$type<Record<string, unknown>>()
            .notNull(),
        attestationHash: text('attestation_hash').notNull(),
        signature: text('signature').notNull(),
        signerKeyId: text('signer_key_id').notNull(),
        signerPublicKey: text('signer_public_key').notNull(),
        verified: boolean('verified').notNull().default(false),
        verifiedAt: timestamp('verified_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('dr_restore_attestations_manifest_created_idx').on(
            table.manifestId,
            table.createdAt.desc()
        ),
        check(
            'dr_restore_attestations_organization_id_check',
            sql`char_length(${table.organizationId}) >= 1 AND char_length(${table.organizationId}) <= 200`
        ),
        check(
            'dr_restore_attestations_restore_node_id_check',
            sql`char_length(${table.restoreNodeId}) >= 1 AND char_length(${table.restoreNodeId}) <= 200`
        ),
        check(
            'dr_restore_attestations_drill_id_check',
            sql`${table.drillId} IS NULL OR (char_length(${table.drillId}) >= 1 AND char_length(${table.drillId}) <= 200)`
        ),
        check(
            'dr_restore_attestations_status_check',
            sql`${table.status} IN ('passed', 'failed')`
        ),
        check(
            'dr_restore_attestations_attestation_check',
            sql`jsonb_typeof(${table.attestation}) = 'object' AND pg_column_size(${table.attestation}) <= 131072`
        ),
        check(
            'dr_restore_attestations_attestation_hash_check',
            sql`${table.attestationHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'dr_restore_attestations_signature_check',
            sql`char_length(${table.signature}) >= 1 AND char_length(${table.signature}) <= 2048`
        ),
        check(
            'dr_restore_attestations_signer_key_id_check',
            sql`char_length(${table.signerKeyId}) >= 1 AND char_length(${table.signerKeyId}) <= 200`
        ),
        check(
            'dr_restore_attestations_signer_public_key_check',
            sql`char_length(${table.signerPublicKey}) >= 1 AND char_length(${table.signerPublicKey}) <= 4096`
        ),
    ]
)

export const drRecoveryKits = pgTable(
    'dr_recovery_kits',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        kitId: text('kit_id').notNull(),
        threshold: integer('threshold').notNull(),
        totalShares: integer('total_shares').notNull(),
        secretFingerprint: text('secret_fingerprint').notNull(),
        status: text('status')
            .$type<DrRecoveryKitStatus>()
            .notNull()
            .default('active'),
        createdBy: text('created_by'),
        rowVersion: integer('row_version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('dr_recovery_kits_org_kit_uidx').on(
            table.organizationId,
            table.kitId
        ),
        index('dr_recovery_kits_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        check(
            'dr_recovery_kits_organization_id_check',
            sql`char_length(${table.organizationId}) >= 1 AND char_length(${table.organizationId}) <= 200`
        ),
        check(
            'dr_recovery_kits_kit_id_check',
            sql`char_length(${table.kitId}) >= 1 AND char_length(${table.kitId}) <= 200`
        ),
        check('dr_recovery_kits_threshold_check', sql`${table.threshold} >= 2`),
        check(
            'dr_recovery_kits_total_shares_check',
            sql`${table.totalShares} >= ${table.threshold} AND ${table.totalShares} <= 255`
        ),
        check(
            'dr_recovery_kits_secret_fingerprint_check',
            sql`${table.secretFingerprint} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'dr_recovery_kits_status_check',
            sql`${table.status} IN ('active', 'revoked')`
        ),
        check(
            'dr_recovery_kits_created_by_check',
            sql`${table.createdBy} IS NULL OR char_length(${table.createdBy}) <= 200`
        ),
        check(
            'dr_recovery_kits_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const drRecoveryShares = pgTable(
    'dr_recovery_shares',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        kitId: uuid('kit_id')
            .notNull()
            .references(() => drRecoveryKits.id, { onDelete: 'cascade' }),
        shareIndex: integer('share_index').notNull(),
        custodian: text('custodian').notNull(),
        shareSealed: encryptedText('share_sealed').notNull(),
        shareChecksum: text('share_checksum').notNull(),
        status: text('status')
            .$type<DrRecoveryShareStatus>()
            .notNull()
            .default('active'),
        collectedAt: timestamp('collected_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('dr_recovery_shares_kit_share_uidx').on(
            table.kitId,
            table.shareIndex
        ),
        index('dr_recovery_shares_kit_status_idx').on(
            table.kitId,
            table.status
        ),
        check(
            'dr_recovery_shares_organization_id_check',
            sql`char_length(${table.organizationId}) >= 1 AND char_length(${table.organizationId}) <= 200`
        ),
        check(
            'dr_recovery_shares_share_index_check',
            sql`${table.shareIndex} >= 0`
        ),
        check(
            'dr_recovery_shares_custodian_check',
            sql`char_length(${table.custodian}) >= 1 AND char_length(${table.custodian}) <= 200`
        ),
        check(
            'dr_recovery_shares_share_checksum_check',
            sql`${table.shareChecksum} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'dr_recovery_shares_status_check',
            sql`${table.status} IN ('active', 'collected', 'revoked')`
        ),
    ]
)

export type DrSnapshotManifestRow = typeof drSnapshotManifests.$inferSelect
export type NewDrSnapshotManifestRow = typeof drSnapshotManifests.$inferInsert
export type DrShardReplicaRow = typeof drShardReplicas.$inferSelect
export type NewDrShardReplicaRow = typeof drShardReplicas.$inferInsert
export type DrRepairJobRow = typeof drRepairJobs.$inferSelect
export type NewDrRepairJobRow = typeof drRepairJobs.$inferInsert
export type DrRestoreAttestationRow = typeof drRestoreAttestations.$inferSelect
export type NewDrRestoreAttestationRow =
    typeof drRestoreAttestations.$inferInsert
export type DrRecoveryKitRow = typeof drRecoveryKits.$inferSelect
export type NewDrRecoveryKitRow = typeof drRecoveryKits.$inferInsert
export type DrRecoveryShareRow = typeof drRecoveryShares.$inferSelect
export type NewDrRecoveryShareRow = typeof drRecoveryShares.$inferInsert
