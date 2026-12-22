import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    drRecoveryKits,
    drRecoveryShares,
    drRepairJobs,
    drRestoreAttestations,
    drShardReplicas,
    drSnapshotManifests,
    type DrManifestStatus,
    type DrRecoveryKitRow,
    type DrRecoveryKitStatus,
    type DrRecoveryShareRow,
    type DrRecoveryShareStatus,
    type DrRepairJobRow,
    type DrRepairStatus,
    type DrRestoreAttestationRow,
    type DrRestoreStatus,
    type DrShardReplicaRow,
    type DrShardStatus,
    type DrSnapshotManifestRow,
} from '@deployer/schema/global/fleet/dr-replication'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import { FleetDb } from '../../core/database/fleet-db'

import { DrStorageFailure } from './dr-replication.errors'
import type {
    DrManifestRecord,
    DrRecoveryKitRecord,
    DrRecoveryShareRecord,
    DrRepairJobRecord,
    DrReplicationRepositoryShape,
    DrRestoreAttestationRecord,
    DrShardReplicaRecord,
    DrShardReplicaPatch,
    DrRepairJobPatch,
    NewDrManifestRecord,
    NewDrRecoveryKitRecord,
    NewDrRecoveryShareRecord,
    NewDrRepairJobRecord,
    NewDrRestoreAttestationRecord,
    NewDrShardReplicaRecord,
} from './dr-replication.ports'

function toManifestRecord(row: DrSnapshotManifestRow): DrManifestRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        snapshotId: row.snapshotId,
        sourceNodeId: row.sourceNodeId,
        manifest: row.manifest,
        manifestHash: row.manifestHash,
        signature: row.signature,
        signerKeyId: row.signerKeyId,
        signerPublicKey: row.signerPublicKey,
        rosterSettingKey: row.rosterSettingKey,
        status: row.status as DrManifestStatus,
        createdBy: row.createdBy,
        rowVersion: row.rowVersion,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toShardReplicaRecord(row: DrShardReplicaRow): DrShardReplicaRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        manifestId: row.manifestId,
        shardIndex: row.shardIndex,
        totalShards: row.totalShards,
        peerNodeId: row.peerNodeId,
        checksum: row.checksum,
        sizeBytes: row.sizeBytes,
        status: row.status as DrShardStatus,
        attempts: row.attempts,
        lastVerifiedAt: row.lastVerifiedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toRepairJobRecord(row: DrRepairJobRow): DrRepairJobRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        manifestId: row.manifestId,
        shardIndex: row.shardIndex,
        sourcePeerId: row.sourcePeerId,
        targetPeerId: row.targetPeerId,
        status: row.status as DrRepairStatus,
        attempts: row.attempts,
        lastError: row.lastError,
        rowVersion: row.rowVersion,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toRestoreAttestationRecord(
    row: DrRestoreAttestationRow
): DrRestoreAttestationRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        manifestId: row.manifestId,
        restoreNodeId: row.restoreNodeId,
        drillId: row.drillId,
        status: row.status as DrRestoreStatus,
        attestation: row.attestation,
        attestationHash: row.attestationHash,
        signature: row.signature,
        signerKeyId: row.signerKeyId,
        signerPublicKey: row.signerPublicKey,
        verified: row.verified,
        verifiedAt: row.verifiedAt,
        createdAt: row.createdAt,
    }
}

function toRecoveryKitRecord(row: DrRecoveryKitRow): DrRecoveryKitRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        kitId: row.kitId,
        threshold: row.threshold,
        totalShares: row.totalShares,
        secretFingerprint: row.secretFingerprint,
        status: row.status as DrRecoveryKitStatus,
        createdBy: row.createdBy,
        rowVersion: row.rowVersion,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toRecoveryShareRecord(row: DrRecoveryShareRow): DrRecoveryShareRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        kitId: row.kitId,
        shareIndex: row.shareIndex,
        custodian: row.custodian,
        shareSealed: row.shareSealed,
        shareChecksum: row.shareChecksum,
        status: row.status as DrRecoveryShareStatus,
        collectedAt: row.collectedAt,
        createdAt: row.createdAt,
    }
}

function runStorage<A>(
    operation: string,
    query: (db: GlobalDatabase) => Promise<A>
): Effect.Effect<A, DrStorageFailure, FleetDb | DatabasePort> {
    return Effect.gen(function* () {
        const database = yield* FleetDb
        return yield* database.use(query)
    }).pipe(
        Effect.mapError((cause) =>
            cause instanceof DrStorageFailure
                ? cause
                : new DrStorageFailure({
                      operation,
                      reason:
                          cause instanceof Error
                              ? cause.message
                              : 'database operation failed',
                  })
        )
    )
}

class DrReplicationRepositoryImpl implements DrReplicationRepositoryShape {
    createManifest(
        input: NewDrManifestRecord
    ): ReturnType<DrReplicationRepositoryShape['createManifest']> {
        return runStorage('createManifest', async (db) => {
            const rows = await db
                .insert(drSnapshotManifests)
                .values(input)
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('dr_snapshot_manifests insert returned no row')
            }
            return toManifestRecord(row)
        })
    }

    getManifest(
        organizationId: string,
        manifestId: string
    ): ReturnType<DrReplicationRepositoryShape['getManifest']> {
        return runStorage('getManifest', async (db) => {
            const rows = await db
                .select()
                .from(drSnapshotManifests)
                .where(
                    and(
                        eq(drSnapshotManifests.organizationId, organizationId),
                        eq(drSnapshotManifests.id, manifestId)
                    )
                )
                .limit(1)
            const row = rows[0]
            return row === undefined ? null : toManifestRecord(row)
        })
    }

    getManifestBySnapshot(
        organizationId: string,
        snapshotId: string
    ): ReturnType<DrReplicationRepositoryShape['getManifestBySnapshot']> {
        return runStorage('getManifestBySnapshot', async (db) => {
            const rows = await db
                .select()
                .from(drSnapshotManifests)
                .where(
                    and(
                        eq(drSnapshotManifests.organizationId, organizationId),
                        eq(drSnapshotManifests.snapshotId, snapshotId)
                    )
                )
                .limit(1)
            const row = rows[0]
            return row === undefined ? null : toManifestRecord(row)
        })
    }

    listManifests(
        filter: Parameters<DrReplicationRepositoryShape['listManifests']>[0]
    ): ReturnType<DrReplicationRepositoryShape['listManifests']> {
        return runStorage('listManifests', async (db) => {
            const conditions = [
                eq(drSnapshotManifests.organizationId, filter.organizationId),
            ]
            if (filter.status !== undefined) {
                conditions.push(eq(drSnapshotManifests.status, filter.status))
            }
            const rows = await db
                .select()
                .from(drSnapshotManifests)
                .where(and(...conditions))
                .orderBy(desc(drSnapshotManifests.createdAt))
                .limit(Math.min(200, Math.max(1, filter.limit ?? 50)))
            return rows.map(toManifestRecord)
        })
    }

    updateManifestStatus(
        input: Parameters<
            DrReplicationRepositoryShape['updateManifestStatus']
        >[0]
    ): ReturnType<DrReplicationRepositoryShape['updateManifestStatus']> {
        return runStorage('updateManifestStatus', async (db) => {
            const rows = await db
                .update(drSnapshotManifests)
                .set({
                    status: input.status,
                    updatedAt: input.updatedAt,
                    ...(input.rosterSettingKey === undefined
                        ? {}
                        : { rosterSettingKey: input.rosterSettingKey }),
                })
                .where(
                    and(
                        eq(
                            drSnapshotManifests.organizationId,
                            input.organizationId
                        ),
                        eq(drSnapshotManifests.id, input.id)
                    )
                )
                .returning()
            const row = rows[0]
            return row === undefined ? null : toManifestRecord(row)
        })
    }

    upsertShardReplica(
        input: NewDrShardReplicaRecord
    ): ReturnType<DrReplicationRepositoryShape['upsertShardReplica']> {
        return runStorage('upsertShardReplica', async (db) => {
            const rows = await db
                .insert(drShardReplicas)
                .values(input)
                .onConflictDoUpdate({
                    target: [
                        drShardReplicas.manifestId,
                        drShardReplicas.shardIndex,
                        drShardReplicas.peerNodeId,
                    ],
                    set: {
                        checksum: input.checksum,
                        sizeBytes: input.sizeBytes,
                        status: input.status,
                        attempts: input.attempts,
                        lastVerifiedAt: input.lastVerifiedAt,
                        updatedAt: input.updatedAt,
                    },
                })
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('dr_shard_replicas upsert returned no row')
            }
            return toShardReplicaRecord(row)
        })
    }

    listShardReplicas(
        organizationId: string,
        manifestId: string
    ): ReturnType<DrReplicationRepositoryShape['listShardReplicas']> {
        return runStorage('listShardReplicas', async (db) => {
            const rows = await db
                .select()
                .from(drShardReplicas)
                .where(
                    and(
                        eq(drShardReplicas.organizationId, organizationId),
                        eq(drShardReplicas.manifestId, manifestId)
                    )
                )
                .orderBy(drShardReplicas.shardIndex, drShardReplicas.peerNodeId)
            return rows.map(toShardReplicaRecord)
        })
    }

    updateShardReplica(input: {
        readonly organizationId: string
        readonly id: string
        readonly patch: DrShardReplicaPatch
    }): ReturnType<DrReplicationRepositoryShape['updateShardReplica']> {
        return runStorage('updateShardReplica', async (db) => {
            const rows = await db
                .update(drShardReplicas)
                .set(input.patch)
                .where(
                    and(
                        eq(
                            drShardReplicas.organizationId,
                            input.organizationId
                        ),
                        eq(drShardReplicas.id, input.id)
                    )
                )
                .returning()
            const row = rows[0]
            return row === undefined ? null : toShardReplicaRecord(row)
        })
    }

    createRepairJob(
        input: NewDrRepairJobRecord
    ): ReturnType<DrReplicationRepositoryShape['createRepairJob']> {
        return runStorage('createRepairJob', async (db) => {
            const rows = await db.insert(drRepairJobs).values(input).returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('dr_repair_jobs insert returned no row')
            }
            return toRepairJobRecord(row)
        })
    }

    updateRepairJob(input: {
        readonly organizationId: string
        readonly id: string
        readonly patch: DrRepairJobPatch
    }): ReturnType<DrReplicationRepositoryShape['updateRepairJob']> {
        return runStorage('updateRepairJob', async (db) => {
            const rows = await db
                .update(drRepairJobs)
                .set(input.patch)
                .where(
                    and(
                        eq(drRepairJobs.organizationId, input.organizationId),
                        eq(drRepairJobs.id, input.id)
                    )
                )
                .returning()
            const row = rows[0]
            return row === undefined ? null : toRepairJobRecord(row)
        })
    }

    listRepairJobs(
        organizationId: string,
        manifestId: string
    ): ReturnType<DrReplicationRepositoryShape['listRepairJobs']> {
        return runStorage('listRepairJobs', async (db) => {
            const rows = await db
                .select()
                .from(drRepairJobs)
                .where(
                    and(
                        eq(drRepairJobs.organizationId, organizationId),
                        eq(drRepairJobs.manifestId, manifestId)
                    )
                )
                .orderBy(desc(drRepairJobs.createdAt))
            return rows.map(toRepairJobRecord)
        })
    }

    createRestoreAttestation(
        input: NewDrRestoreAttestationRecord
    ): ReturnType<DrReplicationRepositoryShape['createRestoreAttestation']> {
        return runStorage('createRestoreAttestation', async (db) => {
            const rows = await db
                .insert(drRestoreAttestations)
                .values(input)
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error(
                    'dr_restore_attestations insert returned no row'
                )
            }
            return toRestoreAttestationRecord(row)
        })
    }

    listRestoreAttestations(
        organizationId: string,
        manifestId: string,
        limit = 50
    ): ReturnType<DrReplicationRepositoryShape['listRestoreAttestations']> {
        return runStorage('listRestoreAttestations', async (db) => {
            const rows = await db
                .select()
                .from(drRestoreAttestations)
                .where(
                    and(
                        eq(
                            drRestoreAttestations.organizationId,
                            organizationId
                        ),
                        eq(drRestoreAttestations.manifestId, manifestId)
                    )
                )
                .orderBy(desc(drRestoreAttestations.createdAt))
                .limit(Math.min(200, Math.max(1, limit)))
            return rows.map(toRestoreAttestationRecord)
        })
    }

    createRecoveryKit(
        input: NewDrRecoveryKitRecord
    ): ReturnType<DrReplicationRepositoryShape['createRecoveryKit']> {
        return runStorage('createRecoveryKit', async (db) => {
            const rows = await db
                .insert(drRecoveryKits)
                .values(input)
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('dr_recovery_kits insert returned no row')
            }
            return toRecoveryKitRecord(row)
        })
    }

    findRecoveryKitByKitId(
        organizationId: string,
        kitId: string
    ): ReturnType<DrReplicationRepositoryShape['findRecoveryKitByKitId']> {
        return runStorage('findRecoveryKitByKitId', async (db) => {
            const rows = await db
                .select()
                .from(drRecoveryKits)
                .where(
                    and(
                        eq(drRecoveryKits.organizationId, organizationId),
                        eq(drRecoveryKits.kitId, kitId)
                    )
                )
                .limit(1)
            const row = rows[0]
            return row === undefined ? null : toRecoveryKitRecord(row)
        })
    }

    listRecoveryKits(
        filter: Parameters<DrReplicationRepositoryShape['listRecoveryKits']>[0]
    ): ReturnType<DrReplicationRepositoryShape['listRecoveryKits']> {
        return runStorage('listRecoveryKits', async (db) => {
            const rows = await db
                .select()
                .from(drRecoveryKits)
                .where(eq(drRecoveryKits.organizationId, filter.organizationId))
                .orderBy(desc(drRecoveryKits.createdAt))
                .limit(Math.min(200, Math.max(1, filter.limit ?? 50)))
            return rows.map(toRecoveryKitRecord)
        })
    }

    updateRecoveryKitStatus(input: {
        readonly organizationId: string
        readonly id: string
        readonly status: DrRecoveryKitStatus
        readonly updatedAt: Date
    }): ReturnType<DrReplicationRepositoryShape['updateRecoveryKitStatus']> {
        return runStorage('updateRecoveryKitStatus', async (db) => {
            const rows = await db
                .update(drRecoveryKits)
                .set({ status: input.status, updatedAt: input.updatedAt })
                .where(
                    and(
                        eq(drRecoveryKits.organizationId, input.organizationId),
                        eq(drRecoveryKits.id, input.id)
                    )
                )
                .returning()
            const row = rows[0]
            return row === undefined ? null : toRecoveryKitRecord(row)
        })
    }

    createRecoveryShares(
        inputs: readonly NewDrRecoveryShareRecord[]
    ): ReturnType<DrReplicationRepositoryShape['createRecoveryShares']> {
        if (inputs.length === 0) return Effect.succeed([])
        return runStorage('createRecoveryShares', async (db) => {
            const rows = await db
                .insert(drRecoveryShares)
                .values([...inputs])
                .returning()
            return rows.map(toRecoveryShareRecord)
        })
    }

    listRecoveryShares(
        organizationId: string,
        kitId: string
    ): ReturnType<DrReplicationRepositoryShape['listRecoveryShares']> {
        return runStorage('listRecoveryShares', async (db) => {
            const rows = await db
                .select()
                .from(drRecoveryShares)
                .where(
                    and(
                        eq(drRecoveryShares.organizationId, organizationId),
                        eq(drRecoveryShares.kitId, kitId)
                    )
                )
                .orderBy(drRecoveryShares.shareIndex)
            return rows.map(toRecoveryShareRecord)
        })
    }

    updateRecoveryShare(input: {
        readonly organizationId: string
        readonly id: string
        readonly status: DrRecoveryShareStatus
        readonly collectedAt?: Date | null
    }): ReturnType<DrReplicationRepositoryShape['updateRecoveryShare']> {
        return runStorage('updateRecoveryShare', async (db) => {
            const rows = await db
                .update(drRecoveryShares)
                .set({
                    status: input.status,
                    ...(input.collectedAt === undefined
                        ? {}
                        : { collectedAt: input.collectedAt }),
                })
                .where(
                    and(
                        eq(
                            drRecoveryShares.organizationId,
                            input.organizationId
                        ),
                        eq(drRecoveryShares.id, input.id)
                    )
                )
                .returning()
            const row = rows[0]
            return row === undefined ? null : toRecoveryShareRecord(row)
        })
    }
}

export class DrReplicationRepository extends Context.Service<
    DrReplicationRepository,
    DrReplicationRepositoryShape
>()('fleet/DrReplicationRepository') {
    static readonly live = DrReplicationRepositoryImpl
}
