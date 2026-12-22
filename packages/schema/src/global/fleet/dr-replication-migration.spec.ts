import { readFileSync } from 'node:fs'

import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { GLOBAL_MIGRATIONS_DIR, listGlobalMigrations } from '../../migrations'

import {
    drRecoveryKits,
    drRecoveryShares,
    drRepairJobs,
    drRestoreAttestations,
    drShardReplicas,
    drSnapshotManifests,
} from './dr-replication'

const migrations = listGlobalMigrations(GLOBAL_MIGRATIONS_DIR)
const migration = migrations.find((candidate) =>
    candidate.name.endsWith('_0400_dr_replication')
)
const raw =
    migration === undefined ? '' : readFileSync(migration.sqlPath, 'utf8')
const flat = raw.replace(/\s+/g, ' ').trim()

const tables = [
    drSnapshotManifests,
    drShardReplicas,
    drRepairJobs,
    drRestoreAttestations,
    drRecoveryKits,
    drRecoveryShares,
] as const

const tableConfig = (table: Parameters<typeof getTableConfig>[0]) =>
    getTableConfig(table)
const columnNamesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    tableConfig(table).columns.map((column) => column.name)
const indexesOf = (table: Parameters<typeof getTableConfig>[0]) =>
    tableConfig(table).indexes.map((index) => ({
        name: index.config.name,
        unique: index.config.unique,
        columns: index.config.columns.map(
            (column) => (column as { name?: string }).name
        ),
    }))
const checksOf = (table: Parameters<typeof getTableConfig>[0]) =>
    tableConfig(table).checks.map((entry) => entry.name)

describe('0400 DR replication migration', () => {
    it('ships in global order at slot 0400 with unique migration names', () => {
        expect(migration).toBeDefined()
        expect(migration?.name).toBe('20261216024100_0400_dr_replication')
        expect(raw).toContain('--> statement-breakpoint')
        expect(raw).toContain('CREATE TABLE IF NOT EXISTS')
        expect(raw).toContain('CREATE INDEX IF NOT EXISTS')
        expect(raw).toContain('CREATE UNIQUE INDEX IF NOT EXISTS')
        const names = migrations.map((candidate) => candidate.name)
        const of = (suffix: string) =>
            names.findIndex((name) => name.endsWith(suffix))
        expect(of('_0400_dr_replication')).toBeGreaterThan(
            of('_0367_inbound_webhooks')
        )
        expect(of('_0400_dr_replication')).toBeGreaterThan(
            of('_0384_audit_org_attribution')
        )
        expect(new Set(names).size).toBe(names.length)
    })

    it('creates the six DR tables with constraints, FKs and indexes', () => {
        for (const table of [
            'dr_snapshot_manifests',
            'dr_shard_replicas',
            'dr_repair_jobs',
            'dr_restore_attestations',
            'dr_recovery_kits',
            'dr_recovery_shares',
        ]) {
            expect(flat).toContain(`CREATE TABLE IF NOT EXISTS "${table}"`)
        }
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "dr_snapshot_manifests_org_snapshot_uidx" ON "dr_snapshot_manifests" ("organization_id", "snapshot_id")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "dr_snapshot_manifests_org_status_idx" ON "dr_snapshot_manifests" ("organization_id", "status")`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "dr_shard_replicas_manifest_shard_peer_uidx" ON "dr_shard_replicas" ("manifest_id", "shard_index", "peer_node_id")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "dr_shard_replicas_manifest_status_idx" ON "dr_shard_replicas" ("manifest_id", "status")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "dr_repair_jobs_manifest_status_idx" ON "dr_repair_jobs" ("manifest_id", "status")`
        )
        expect(flat).toContain(
            `CREATE INDEX IF NOT EXISTS "dr_restore_attestations_manifest_created_idx" ON "dr_restore_attestations" ("manifest_id", "created_at" DESC)`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "dr_recovery_kits_org_kit_uidx" ON "dr_recovery_kits" ("organization_id", "kit_id")`
        )
        expect(flat).toContain(
            `CREATE UNIQUE INDEX IF NOT EXISTS "dr_recovery_shares_kit_share_uidx" ON "dr_recovery_shares" ("kit_id", "share_index")`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_snapshot_manifests_manifest_hash_check" CHECK ("manifest_hash" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_snapshot_manifests_status_check" CHECK ("status" IN ('active', 'superseded', 'revoked'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_shard_replicas_shard_range_check" CHECK ("shard_index" < "total_shards")`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_shard_replicas_total_shards_check" CHECK ("total_shards" > 0)`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_shard_replicas_size_bytes_check" CHECK ("size_bytes" >= 0)`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_shard_replicas_status_check" CHECK ("status" IN ('pending', 'stored', 'missing', 'corrupt', 'repairing'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_repair_jobs_status_check" CHECK ("status" IN ('queued', 'running', 'completed', 'failed'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_restore_attestations_status_check" CHECK ("status" IN ('passed', 'failed'))`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_recovery_kits_threshold_check" CHECK ("threshold" >= 2)`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_recovery_kits_total_shares_check" CHECK ("total_shares" >= "threshold" AND "total_shares" <= 255)`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_recovery_kits_secret_fingerprint_check" CHECK ("secret_fingerprint" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_recovery_shares_share_index_check" CHECK ("share_index" >= 0)`
        )
        expect(flat).toContain(
            `CONSTRAINT "dr_recovery_shares_share_checksum_check" CHECK ("share_checksum" ~ '^[0-9a-f]{64}$')`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("manifest_id") REFERENCES "dr_snapshot_manifests"("id") ON DELETE CASCADE`
        )
        expect(flat).toContain(
            `FOREIGN KEY ("kit_id") REFERENCES "dr_recovery_kits"("id") ON DELETE CASCADE`
        )
    })

    it('mirrors the Drizzle tables, columns, indexes and checks', () => {
        expect(tables.map((table) => tableConfig(table).name)).toEqual([
            'dr_snapshot_manifests',
            'dr_shard_replicas',
            'dr_repair_jobs',
            'dr_restore_attestations',
            'dr_recovery_kits',
            'dr_recovery_shares',
        ])
        expect(columnNamesOf(drSnapshotManifests)).toEqual([
            'id',
            'organization_id',
            'snapshot_id',
            'source_node_id',
            'manifest',
            'manifest_hash',
            'signature',
            'signer_key_id',
            'signer_public_key',
            'roster_setting_key',
            'status',
            'created_by',
            'row_version',
            'created_at',
            'updated_at',
        ])
        expect(columnNamesOf(drShardReplicas)).toEqual([
            'id',
            'organization_id',
            'manifest_id',
            'shard_index',
            'total_shards',
            'peer_node_id',
            'checksum',
            'size_bytes',
            'status',
            'attempts',
            'last_verified_at',
            'created_at',
            'updated_at',
        ])
        expect(columnNamesOf(drRepairJobs)).toEqual([
            'id',
            'organization_id',
            'manifest_id',
            'shard_index',
            'source_peer_id',
            'target_peer_id',
            'status',
            'attempts',
            'last_error',
            'row_version',
            'created_at',
            'updated_at',
        ])
        expect(columnNamesOf(drRestoreAttestations)).toEqual([
            'id',
            'organization_id',
            'manifest_id',
            'restore_node_id',
            'drill_id',
            'status',
            'attestation',
            'attestation_hash',
            'signature',
            'signer_key_id',
            'signer_public_key',
            'verified',
            'verified_at',
            'created_at',
        ])
        expect(columnNamesOf(drRecoveryKits)).toEqual([
            'id',
            'organization_id',
            'kit_id',
            'threshold',
            'total_shares',
            'secret_fingerprint',
            'status',
            'created_by',
            'row_version',
            'created_at',
            'updated_at',
        ])
        expect(columnNamesOf(drRecoveryShares)).toEqual([
            'id',
            'organization_id',
            'kit_id',
            'share_index',
            'custodian',
            'share_sealed',
            'share_checksum',
            'status',
            'collected_at',
            'created_at',
        ])
        expect(indexesOf(drSnapshotManifests)).toEqual(
            expect.arrayContaining([
                {
                    name: 'dr_snapshot_manifests_org_snapshot_uidx',
                    unique: true,
                    columns: ['organization_id', 'snapshot_id'],
                },
                {
                    name: 'dr_snapshot_manifests_org_status_idx',
                    unique: false,
                    columns: ['organization_id', 'status'],
                },
            ])
        )
        expect(indexesOf(drShardReplicas)).toEqual(
            expect.arrayContaining([
                {
                    name: 'dr_shard_replicas_manifest_shard_peer_uidx',
                    unique: true,
                    columns: ['manifest_id', 'shard_index', 'peer_node_id'],
                },
                {
                    name: 'dr_shard_replicas_manifest_status_idx',
                    unique: false,
                    columns: ['manifest_id', 'status'],
                },
            ])
        )
        expect(indexesOf(drRecoveryKits)).toEqual(
            expect.arrayContaining([
                {
                    name: 'dr_recovery_kits_org_kit_uidx',
                    unique: true,
                    columns: ['organization_id', 'kit_id'],
                },
            ])
        )
        expect(indexesOf(drRecoveryShares)).toEqual(
            expect.arrayContaining([
                {
                    name: 'dr_recovery_shares_kit_share_uidx',
                    unique: true,
                    columns: ['kit_id', 'share_index'],
                },
            ])
        )
        expect(checksOf(drSnapshotManifests)).toEqual(
            expect.arrayContaining([
                'dr_snapshot_manifests_organization_id_check',
                'dr_snapshot_manifests_snapshot_id_check',
                'dr_snapshot_manifests_source_node_id_check',
                'dr_snapshot_manifests_manifest_check',
                'dr_snapshot_manifests_manifest_hash_check',
                'dr_snapshot_manifests_signature_check',
                'dr_snapshot_manifests_signer_key_id_check',
                'dr_snapshot_manifests_signer_public_key_check',
                'dr_snapshot_manifests_roster_setting_key_check',
                'dr_snapshot_manifests_status_check',
                'dr_snapshot_manifests_created_by_check',
                'dr_snapshot_manifests_row_version_check',
            ])
        )
        expect(checksOf(drShardReplicas)).toEqual(
            expect.arrayContaining([
                'dr_shard_replicas_organization_id_check',
                'dr_shard_replicas_shard_index_check',
                'dr_shard_replicas_shard_range_check',
                'dr_shard_replicas_total_shards_check',
                'dr_shard_replicas_peer_node_id_check',
                'dr_shard_replicas_checksum_check',
                'dr_shard_replicas_size_bytes_check',
                'dr_shard_replicas_status_check',
                'dr_shard_replicas_attempts_check',
            ])
        )
        expect(checksOf(drRepairJobs)).toEqual(
            expect.arrayContaining([
                'dr_repair_jobs_organization_id_check',
                'dr_repair_jobs_shard_index_check',
                'dr_repair_jobs_source_peer_id_check',
                'dr_repair_jobs_target_peer_id_check',
                'dr_repair_jobs_status_check',
                'dr_repair_jobs_attempts_check',
                'dr_repair_jobs_last_error_check',
                'dr_repair_jobs_row_version_check',
            ])
        )
        expect(checksOf(drRestoreAttestations)).toEqual(
            expect.arrayContaining([
                'dr_restore_attestations_organization_id_check',
                'dr_restore_attestations_restore_node_id_check',
                'dr_restore_attestations_drill_id_check',
                'dr_restore_attestations_status_check',
                'dr_restore_attestations_attestation_check',
                'dr_restore_attestations_attestation_hash_check',
                'dr_restore_attestations_signature_check',
                'dr_restore_attestations_signer_key_id_check',
                'dr_restore_attestations_signer_public_key_check',
            ])
        )
        expect(checksOf(drRecoveryKits)).toEqual(
            expect.arrayContaining([
                'dr_recovery_kits_organization_id_check',
                'dr_recovery_kits_kit_id_check',
                'dr_recovery_kits_threshold_check',
                'dr_recovery_kits_total_shares_check',
                'dr_recovery_kits_secret_fingerprint_check',
                'dr_recovery_kits_status_check',
                'dr_recovery_kits_created_by_check',
                'dr_recovery_kits_row_version_check',
            ])
        )
        expect(checksOf(drRecoveryShares)).toEqual(
            expect.arrayContaining([
                'dr_recovery_shares_organization_id_check',
                'dr_recovery_shares_share_index_check',
                'dr_recovery_shares_custodian_check',
                'dr_recovery_shares_share_checksum_check',
                'dr_recovery_shares_status_check',
            ])
        )
    })

    it('stores share material only through the encrypted share_sealed column', () => {
        const shareColumns = columnNamesOf(drRecoveryShares)
        expect(shareColumns).toContain('share_sealed')
        expect(shareColumns).not.toContain('share_plaintext')
        expect(shareColumns).not.toContain('share')
        const denied =
            /password|passwd|private_key|credential|api_key|access_token|refresh_token|plaintext/i
        for (const table of tables) {
            for (const column of columnNamesOf(table)) {
                expect(column).not.toMatch(denied)
            }
        }
        expect(raw).not.toMatch(
            /"(password|passwd|private_key|credential|api_key|access_token|refresh_token|plaintext)"/i
        )
        expect(raw).toContain('"share_sealed" text NOT NULL')
    })
})
