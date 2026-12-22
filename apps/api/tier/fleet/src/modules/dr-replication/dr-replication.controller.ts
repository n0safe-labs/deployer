import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { drReplicationContract } from '@deployer/fleet-contracts/modules/dr-replication/contracts'
import {
    DR_REPLICATION_ERROR_CODES,
    drFreshNodeRestoreResultSchema,
    drManifestPublishResultSchema,
    drManifestViewSchema,
    drRecoveryKitRecoverResultSchema,
    drRecoveryKitSchema,
    drRestoreAttestationSchema,
    drShardRepairResultSchema,
} from '@deployer/fleet-contracts/modules/dr-replication/schemas'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Mesh } from '../../core/access/fleet.resources'

import {
    DrManifestNotFound,
    DrManifestSignatureInvalid,
    DrPeerTransferRefused,
    DrRecoveryKitInvalid,
    DrRecoveryKitUnavailable,
    DrRecoveryShareInvalid,
    DrRecoveryThresholdNotMet,
    DrRepairSourceUnavailable,
    DrRestoreAttestationInvalid,
    DrRosterUnavailable,
    DrSecretSealUnavailable,
    DrShardChecksumMismatch,
    DrShardMissing,
    DrShardPlacementRefused,
    DrStorageFailure,
    isDrReplicationDomainError,
    type DrReplicationDomainError,
} from './dr-replication.errors'
import { DrReplication } from './dr-replication.service'

function codeOf(error: DrReplicationDomainError): string {
    if (error instanceof DrManifestSignatureInvalid)
        return DR_REPLICATION_ERROR_CODES.manifestSignatureInvalid
    if (error instanceof DrManifestNotFound)
        return DR_REPLICATION_ERROR_CODES.manifestNotFound
    if (error instanceof DrShardMissing)
        return DR_REPLICATION_ERROR_CODES.shardMissing
    if (error instanceof DrShardChecksumMismatch)
        return DR_REPLICATION_ERROR_CODES.shardChecksumMismatch
    if (error instanceof DrPeerTransferRefused)
        return DR_REPLICATION_ERROR_CODES.peerTransferRefused
    if (error instanceof DrShardPlacementRefused)
        return DR_REPLICATION_ERROR_CODES.shardPlacementRefused
    if (error instanceof DrRepairSourceUnavailable)
        return DR_REPLICATION_ERROR_CODES.repairSourceUnavailable
    if (error instanceof DrRosterUnavailable)
        return DR_REPLICATION_ERROR_CODES.rosterUnavailable
    if (error instanceof DrRecoveryKitUnavailable)
        return DR_REPLICATION_ERROR_CODES.recoveryKitUnavailable
    if (error instanceof DrRecoveryKitInvalid)
        return DR_REPLICATION_ERROR_CODES.recoveryKitInvalid
    if (error instanceof DrRecoveryThresholdNotMet)
        return DR_REPLICATION_ERROR_CODES.recoveryThresholdNotMet
    if (error instanceof DrRecoveryShareInvalid)
        return DR_REPLICATION_ERROR_CODES.recoveryShareInvalid
    if (error instanceof DrSecretSealUnavailable)
        return DR_REPLICATION_ERROR_CODES.secretSealUnavailable
    if (error instanceof DrRestoreAttestationInvalid)
        return DR_REPLICATION_ERROR_CODES.restoreAttestationInvalid
    if (error instanceof DrStorageFailure)
        return DR_REPLICATION_ERROR_CODES.storageFailure
    return DR_REPLICATION_ERROR_CODES.storageFailure
}

function mapDrFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error): unknown => {
            if (!isDrReplicationDomainError(error)) return error
            const detail = error as unknown as {
                readonly reason?: string
                readonly dependency?: string
                readonly manualPath?: string
                readonly shardIndex?: number
                readonly peerNodeId?: string
            }
            return new ORPCError('DR_REPLICATION_REFUSED', {
                message: error.publicMessage(),
                data: {
                    code: codeOf(error),
                    reason: detail.reason ?? error.publicMessage(),
                    ...(detail.dependency === undefined
                        ? {}
                        : { dependency: detail.dependency }),
                    ...(detail.manualPath === undefined
                        ? {}
                        : { manualPath: detail.manualPath }),
                    ...(detail.shardIndex === undefined
                        ? {}
                        : { shardIndex: detail.shardIndex }),
                    ...(detail.peerNodeId === undefined
                        ? {}
                        : { peerNodeId: detail.peerNodeId }),
                },
            })
        })
    )
}

/**
 * I07 F3 — DR replication, shard repair, restore attestation and recovery kits.
 *
 * Thin controller: binds the contract, converts base64 shard/secret bodies to
 * bytes, delegates to the service and never returns raw recovered secret
 * material or sealed shares. Reads require Mesh read; mutations require Mesh
 * operate. Not wired into the app module in this change.
 */
@Controller()
export class DrReplicationController {
    @Implement(drReplicationContract.publishManifest)
    publishManifest() {
        return procedure(drReplicationContract.publishManifest)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('operate')))
            .effect(function* ({ input }) {
                const service = yield* DrReplication
                const result = yield* mapDrFailure(
                    service.publishSignedManifest({
                        snapshotId: input.snapshotId,
                        sourceNodeId: input.sourceNodeId,
                        ...(input.createdAt === undefined
                            ? {}
                            : { createdAt: input.createdAt }),
                        ...(input.expiresAt === undefined
                            ? {}
                            : { expiresAt: input.expiresAt }),
                        encryption: input.encryption,
                        peerNodeIds: input.peerNodeIds,
                        replicationFactor: input.replicationFactor,
                        ...(input.rosterSettingKey === undefined
                            ? {}
                            : { rosterSettingKey: input.rosterSettingKey }),
                        createdBy: input.createdBy ?? null,
                        shards: input.shards.map((shard) => ({
                            shardIndex: shard.shardIndex,
                            totalShards: shard.totalShards,
                            checksum: shard.checksum,
                            sizeBytes: shard.sizeBytes,
                            ...(shard.path === undefined
                                ? {}
                                : { path: shard.path }),
                            bytes: new Uint8Array(
                                Buffer.from(shard.dataBase64, 'base64')
                            ),
                        })),
                    })
                )
                return drManifestPublishResultSchema.parse(result)
            })
    }

    @Implement(drReplicationContract.listManifests)
    listManifests() {
        return procedure(drReplicationContract.listManifests)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const service = yield* DrReplication
                const result = yield* mapDrFailure(
                    service.listManifests({
                        ...(input.query.status === undefined
                            ? {}
                            : { status: input.query.status }),
                        limit: input.query.limit,
                    })
                )
                return drManifestViewSchema.array().parse(result)
            })
    }

    @Implement(drReplicationContract.getManifest)
    getManifest() {
        return procedure(drReplicationContract.getManifest)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const service = yield* DrReplication
                const result = yield* mapDrFailure(
                    service.getManifest(input.query.manifestId)
                )
                return drManifestViewSchema.parse(result)
            })
    }

    @Implement(drReplicationContract.repairShards)
    repairShards() {
        return procedure(drReplicationContract.repairShards)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('operate')))
            .effect(function* ({ input }) {
                const service = yield* DrReplication
                const result = yield* mapDrFailure(
                    service.repairShards(input.manifestId)
                )
                return drShardRepairResultSchema.parse(result)
            })
    }

    @Implement(drReplicationContract.createAttestation)
    createAttestation() {
        return procedure(drReplicationContract.createAttestation)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('operate')))
            .effect(function* ({ input }) {
                const service = yield* DrReplication
                const result = yield* mapDrFailure(service.attestRestore(input))
                return drRestoreAttestationSchema.parse(result)
            })
    }

    @Implement(drReplicationContract.listAttestations)
    listAttestations() {
        return procedure(drReplicationContract.listAttestations)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const service = yield* DrReplication
                const result = yield* mapDrFailure(
                    service.listAttestations({
                        manifestId: input.query.manifestId,
                        limit: input.query.limit,
                    })
                )
                return drRestoreAttestationSchema.array().parse(result)
            })
    }

    @Implement(drReplicationContract.createRecoveryKit)
    createRecoveryKit() {
        return procedure(drReplicationContract.createRecoveryKit)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('operate')))
            .effect(function* ({ input }) {
                const service = yield* DrReplication
                const result = yield* mapDrFailure(
                    service.createRecoveryKit({
                        kitId: input.kitId,
                        threshold: input.threshold,
                        totalShares: input.totalShares,
                        secret: new Uint8Array(
                            Buffer.from(input.secretBase64, 'base64')
                        ),
                        custodians: input.custodians,
                        createdBy: input.createdBy ?? null,
                    })
                )
                return drRecoveryKitSchema.parse(result)
            })
    }

    @Implement(drReplicationContract.listRecoveryKits)
    listRecoveryKits() {
        return procedure(drReplicationContract.listRecoveryKits)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('read')))
            .effect(function* ({ input }) {
                const service = yield* DrReplication
                const result = yield* mapDrFailure(
                    service.listRecoveryKits({ limit: input.query.limit })
                )
                return drRecoveryKitSchema.array().parse(result)
            })
    }

    @Implement(drReplicationContract.recoverFromKit)
    recoverFromKit() {
        return procedure(drReplicationContract.recoverFromKit)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('operate')))
            .effect(function* ({ input }) {
                const service = yield* DrReplication
                const result = yield* mapDrFailure(
                    service.recoverFromKit({
                        kitId: input.kitId,
                        ...(input.shareIndexes === undefined
                            ? {}
                            : { shareIndexes: input.shareIndexes }),
                    })
                )
                return drRecoveryKitRecoverResultSchema.parse({
                    kitId: result.kitId,
                    secretFingerprint: result.secretFingerprint,
                    recovered: true,
                    collectedShareIndexes: result.collectedShareIndexes,
                })
            })
    }

    @Implement(drReplicationContract.freshNodeRestore)
    freshNodeRestore() {
        return procedure(drReplicationContract.freshNodeRestore)
            .use(requireAuth())
            .use(accessRequired(Mesh.can('operate')))
            .effect(function* ({ input }) {
                const service = yield* DrReplication
                const result = yield* mapDrFailure(
                    service.freshNodeRestore({
                        ...(input.manifestId === undefined
                            ? {}
                            : { manifestId: input.manifestId }),
                        ...(input.snapshotId === undefined
                            ? {}
                            : { snapshotId: input.snapshotId }),
                        restoreNodeId: input.restoreNodeId,
                        ...(input.drillId === undefined
                            ? {}
                            : { drillId: input.drillId }),
                        ...(input.sourcePeerIds === undefined
                            ? {}
                            : { sourcePeerIds: input.sourcePeerIds }),
                        ...(input.startedAt === undefined
                            ? {}
                            : { startedAt: input.startedAt }),
                        requireAttestation: input.requireAttestation,
                    })
                )
                return drFreshNodeRestoreResultSchema.parse(result)
            })
    }
}
