import { Context, Effect } from 'effect'

import type {
    DrManifestStatus,
    DrRecoveryKitStatus,
    DrRecoveryShareStatus,
    DrRepairStatus,
    DrRestoreStatus,
    DrShardStatus,
} from '@deployer/schema/global/fleet/dr-replication'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { FleetInvalid } from '../../core/fleet.errors'

import {
    DR_MANIFEST_SIGNATURE_INVALID_CODE,
    DR_REPLICATION_MANUAL_PATH,
    DR_RESTORE_ATTESTATION_INVALID_CODE,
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
} from './dr-replication.errors'
import {
    DrClockPort,
    DrMeshPeerTransferPort,
    DrRosterManifestPort,
    DrSecretSealPort,
    DrSignerPort,
    type DrManifestRecord,
    type DrRecoveryKitRecord,
    type DrRecoveryShareRecord,
    type DrRepairJobRecord,
    type DrRestoreAttestationRecord,
    type DrShardReplicaRecord,
} from './dr-replication.ports'
import { DrReplicationRepository } from './dr-replication.repository'
import {
    canonicalDrAttestationStatement,
    canonicalDrManifestBody,
    checksumHex,
    combineShares,
    drAttestationHash,
    drManifestHash,
    parseDrManifestBody,
    parseDrRestoreAttestationStatement,
    parseSignedDrManifest,
    planFreshNodeRestore,
    planShardPlacement,
    splitSecret,
    verifyBytesChecksum,
    verifySignedDrManifest,
    type DrManifestBody,
    type DrRestoreAttestationStatement,
    type SignedDrManifest,
    type SignedDrRestoreAttestation,
    type ShamirShare,
} from './dr-replication.rules'

import type { FleetDb } from '../../core/database/fleet-db'

const DR_MANIFEST_SETTING_PREFIX = 'dr.manifest.'

export type DrPublishManifestInput = {
    readonly snapshotId: string
    readonly sourceNodeId: string
    readonly createdAt?: string
    readonly expiresAt?: string
    readonly encryption: DrManifestBody['encryption']
    readonly peerNodeIds: readonly string[]
    readonly replicationFactor?: number
    readonly rosterSettingKey?: string
    readonly createdBy?: string | null
    readonly shards: readonly {
        readonly shardIndex: number
        readonly totalShards: number
        readonly checksum: string
        readonly sizeBytes: number
        readonly path?: string
        readonly bytes: Uint8Array
    }[]
}

export type DrManifestView = {
    readonly id: string
    readonly snapshotId: string
    readonly sourceNodeId: string
    readonly manifest: SignedDrManifest
    readonly manifestHash: string
    readonly signature: string
    readonly signerKeyId: string
    readonly signerPublicKey: string
    readonly rosterSettingKey: string | null
    readonly status: DrManifestStatus
    readonly createdBy: string | null
    readonly rowVersion: number
    readonly createdAt: string
    readonly updatedAt: string
}

export type DrShardReplicaView = {
    readonly id: string
    readonly manifestId: string
    readonly shardIndex: number
    readonly totalShards: number
    readonly peerNodeId: string
    readonly checksum: string
    readonly sizeBytes: number
    readonly status: DrShardStatus
    readonly attempts: number
    readonly lastVerifiedAt: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

export type DrRepairJobView = {
    readonly id: string
    readonly manifestId: string
    readonly shardIndex: number
    readonly sourcePeerId: string | null
    readonly targetPeerId: string
    readonly status: DrRepairStatus
    readonly attempts: number
    readonly lastError: string | null
    readonly rowVersion: number
    readonly createdAt: string
    readonly updatedAt: string
}

export type DrRestoreAttestationView = {
    readonly id: string
    readonly manifestId: string
    readonly restoreNodeId: string
    readonly drillId: string | null
    readonly status: DrRestoreStatus
    readonly attestation: Record<string, unknown>
    readonly attestationHash: string
    readonly signature: string
    readonly signerKeyId: string
    readonly signerPublicKey: string
    readonly verified: boolean
    readonly verifiedAt: string | null
    readonly createdAt: string
}

export type DrRecoveryShareSummaryView = {
    readonly shareIndex: number
    readonly custodian: string
    readonly shareChecksum: string
    readonly status: DrRecoveryShareStatus
    readonly collectedAt: string | null
}

export type DrRecoveryKitView = {
    readonly id: string
    readonly kitId: string
    readonly threshold: number
    readonly totalShares: number
    readonly secretFingerprint: string
    readonly status: DrRecoveryKitStatus
    readonly createdBy: string | null
    readonly rowVersion: number
    readonly createdAt: string
    readonly updatedAt: string
    readonly shares: DrRecoveryShareSummaryView[]
}

export type DrManifestPublishResult = {
    readonly manifest: DrManifestView
    readonly replicas: DrShardReplicaView[]
}

export type DrShardRepairResult = {
    readonly manifestId: string
    readonly repaired: number
    readonly jobs: DrRepairJobView[]
    readonly replicas: DrShardReplicaView[]
}

export type DrAttestRestoreInput = {
    readonly manifestId: string
    readonly restoreNodeId: string
    readonly drillId?: string | null
    readonly shardChecksums: readonly {
        readonly shardIndex: number
        readonly checksum: string
    }[]
    readonly startedAt: string
    readonly finishedAt: string
    readonly outcome: DrRestoreStatus
}

export type DrCreateRecoveryKitInput = {
    readonly kitId: string
    readonly threshold: number
    readonly totalShares: number
    readonly secret: Uint8Array
    readonly custodians: readonly string[]
    readonly createdBy?: string | null
}

export type DrRecoverFromKitInput = {
    readonly kitId: string
    readonly shareIndexes?: readonly number[]
}

export type DrRecoverFromKitResult = {
    readonly kitId: string
    readonly secretFingerprint: string
    readonly secret: Uint8Array
    readonly collectedShareIndexes: number[]
}

export type DrFreshNodeRestoreServiceInput = {
    readonly manifestId?: string
    readonly snapshotId?: string
    readonly restoreNodeId: string
    readonly drillId?: string | null
    readonly sourcePeerIds?: readonly string[]
    readonly startedAt?: string
    readonly requireAttestation?: boolean
}

export type DrFreshNodeRestoreView = {
    readonly manifestId: string
    readonly snapshotId: string
    readonly manifestHash: string
    readonly restoreNodeId: string
    readonly status: 'restored'
    readonly steps: readonly {
        readonly sequence: number
        readonly key: string
        readonly title: string
        readonly description: string
    }[]
    readonly checks: readonly {
        readonly key: string
        readonly description: string
    }[]
    readonly fetchedShards: readonly {
        readonly shardIndex: number
        readonly peerNodeId: string
        readonly checksum: string
        readonly sizeBytes: number
    }[]
    readonly attestation: DrRestoreAttestationView
}

export type DrReplicationServiceError =
    | DrManifestSignatureInvalid
    | DrManifestNotFound
    | DrShardMissing
    | DrShardChecksumMismatch
    | DrPeerTransferRefused
    | DrShardPlacementRefused
    | DrRepairSourceUnavailable
    | DrRosterUnavailable
    | DrRecoveryKitUnavailable
    | DrRecoveryKitInvalid
    | DrRecoveryThresholdNotMet
    | DrRecoveryShareInvalid
    | DrSecretSealUnavailable
    | DrRestoreAttestationInvalid
    | DrStorageFailure
    | FleetInvalid

export type DrReplicationRequirements =
    | DrReplicationRepository
    | DrMeshPeerTransferPort
    | DrRosterManifestPort
    | DrSignerPort
    | DrClockPort
    | DrSecretSealPort
    | FleetDb
    | DatabasePort

export type DrReplicationShape = {
    readonly publishSignedManifest: (
        input: DrPublishManifestInput
    ) => Effect.Effect<
        DrManifestPublishResult,
        DrReplicationServiceError,
        DrReplicationRequirements
    >
    readonly listManifests: (query?: {
        readonly status?: DrManifestStatus
        readonly limit?: number
    }) => Effect.Effect<
        DrManifestView[],
        DrReplicationServiceError,
        DrReplicationRequirements
    >
    readonly getManifest: (
        manifestId: string
    ) => Effect.Effect<
        DrManifestView,
        DrReplicationServiceError,
        DrReplicationRequirements
    >
    readonly repairShards: (
        manifestId: string
    ) => Effect.Effect<
        DrShardRepairResult,
        DrReplicationServiceError,
        DrReplicationRequirements
    >
    readonly attestRestore: (
        input: DrAttestRestoreInput
    ) => Effect.Effect<
        DrRestoreAttestationView,
        DrReplicationServiceError,
        DrReplicationRequirements
    >
    readonly listAttestations: (query: {
        readonly manifestId: string
        readonly limit?: number
    }) => Effect.Effect<
        DrRestoreAttestationView[],
        DrReplicationServiceError,
        DrReplicationRequirements
    >
    readonly createRecoveryKit: (
        input: DrCreateRecoveryKitInput
    ) => Effect.Effect<
        DrRecoveryKitView,
        DrReplicationServiceError,
        DrReplicationRequirements
    >
    readonly listRecoveryKits: (query?: {
        readonly limit?: number
    }) => Effect.Effect<
        DrRecoveryKitView[],
        DrReplicationServiceError,
        DrReplicationRequirements
    >
    readonly recoverFromKit: (
        input: DrRecoverFromKitInput
    ) => Effect.Effect<
        DrRecoverFromKitResult,
        DrReplicationServiceError,
        DrReplicationRequirements
    >
    readonly freshNodeRestore: (
        input: DrFreshNodeRestoreServiceInput
    ) => Effect.Effect<
        DrFreshNodeRestoreView,
        DrReplicationServiceError,
        DrReplicationRequirements
    >
}

function iso(value: Date | null): string | null {
    return value === null ? null : value.toISOString()
}

function toManifestView(record: DrManifestRecord): DrManifestView {
    return {
        id: record.id,
        snapshotId: record.snapshotId,
        sourceNodeId: record.sourceNodeId,
        manifest: parseSignedDrManifest(record.manifest),
        manifestHash: record.manifestHash,
        signature: record.signature,
        signerKeyId: record.signerKeyId,
        signerPublicKey: record.signerPublicKey,
        rosterSettingKey: record.rosterSettingKey,
        status: record.status,
        createdBy: record.createdBy,
        rowVersion: record.rowVersion,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    }
}

function toShardReplicaView(record: DrShardReplicaRecord): DrShardReplicaView {
    return {
        id: record.id,
        manifestId: record.manifestId,
        shardIndex: record.shardIndex,
        totalShards: record.totalShards,
        peerNodeId: record.peerNodeId,
        checksum: record.checksum,
        sizeBytes: record.sizeBytes,
        status: record.status,
        attempts: record.attempts,
        lastVerifiedAt: iso(record.lastVerifiedAt),
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    }
}

function toRepairJobView(record: DrRepairJobRecord): DrRepairJobView {
    return {
        id: record.id,
        manifestId: record.manifestId,
        shardIndex: record.shardIndex,
        sourcePeerId: record.sourcePeerId,
        targetPeerId: record.targetPeerId,
        status: record.status,
        attempts: record.attempts,
        lastError: record.lastError,
        rowVersion: record.rowVersion,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    }
}

function toRestoreAttestationView(
    record: DrRestoreAttestationRecord
): DrRestoreAttestationView {
    return {
        id: record.id,
        manifestId: record.manifestId,
        restoreNodeId: record.restoreNodeId,
        drillId: record.drillId,
        status: record.status,
        attestation: record.attestation,
        attestationHash: record.attestationHash,
        signature: record.signature,
        signerKeyId: record.signerKeyId,
        signerPublicKey: record.signerPublicKey,
        verified: record.verified,
        verifiedAt: iso(record.verifiedAt),
        createdAt: record.createdAt.toISOString(),
    }
}

function toRecoveryShareSummary(
    record: DrRecoveryShareRecord
): DrRecoveryShareSummaryView {
    return {
        shareIndex: record.shareIndex,
        custodian: record.custodian,
        shareChecksum: record.shareChecksum,
        status: record.status,
        collectedAt: iso(record.collectedAt),
    }
}

function toRecoveryKitView(
    record: DrRecoveryKitRecord,
    shares: readonly DrRecoveryShareRecord[]
): DrRecoveryKitView {
    return {
        id: record.id,
        kitId: record.kitId,
        threshold: record.threshold,
        totalShares: record.totalShares,
        secretFingerprint: record.secretFingerprint,
        status: record.status,
        createdBy: record.createdBy,
        rowVersion: record.rowVersion,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
        shares: shares.map(toRecoveryShareSummary),
    }
}

function parseStoredManifest(
    record: DrManifestRecord
): Effect.Effect<SignedDrManifest, DrManifestSignatureInvalid> {
    return Effect.try({
        try: () => parseSignedDrManifest(record.manifest),
        catch: (error) =>
            new DrManifestSignatureInvalid({
                code: DR_MANIFEST_SIGNATURE_INVALID_CODE,
                reason:
                    error instanceof Error
                        ? error.message
                        : 'Stored manifest is malformed.',
                snapshotId: record.snapshotId,
            }),
    })
}

const decodeBase64 = (value: string): Uint8Array =>
    new Uint8Array(Buffer.from(value, 'base64'))

const encodeBase64 = (value: Uint8Array): string =>
    Buffer.from(value).toString('base64')

export class DrReplication extends Context.Service<
    DrReplication,
    DrReplicationShape
>()('fleet/DrReplication') {
    static readonly live = class DrReplicationImpl implements DrReplicationShape {
        private persistVerifiedAttestation(
            organizationId: string,
            manifestId: string,
            statementInput: DrRestoreAttestationStatement,
            now: Date
        ): Effect.Effect<
            DrRestoreAttestationRecord,
            DrRestoreAttestationInvalid | DrStorageFailure,
            DrReplicationRepository | DrSignerPort | FleetDb | DatabasePort
        > {
            return Effect.gen(function* () {
                const repo = yield* DrReplicationRepository
                const signer = yield* DrSignerPort
                let statement: DrRestoreAttestationStatement
                try {
                    statement =
                        parseDrRestoreAttestationStatement(statementInput)
                } catch (error) {
                    return yield* Effect.fail(
                        new DrRestoreAttestationInvalid({
                            code: DR_RESTORE_ATTESTATION_INVALID_CODE,
                            manifestId,
                            restoreNodeId: statementInput.restoreNodeId,
                            reason:
                                error instanceof Error
                                    ? error.message
                                    : 'Malformed restore attestation statement.',
                        })
                    )
                }
                const payload = canonicalDrAttestationStatement(statement)
                const attestationHash = drAttestationHash(statement)
                const signature = yield* signer.sign(payload)
                const signerKeyId = yield* signer.keyId()
                const signerPublicKey = yield* signer.publicKey()
                const verified = yield* signer.verify({
                    message: payload,
                    signature,
                    publicKeyPem: signerPublicKey,
                })
                if (!verified) {
                    return yield* Effect.fail(
                        new DrRestoreAttestationInvalid({
                            code: DR_RESTORE_ATTESTATION_INVALID_CODE,
                            manifestId,
                            restoreNodeId: statement.restoreNodeId,
                            reason: 'Restore attestation signature did not verify.',
                        })
                    )
                }
                const signed: SignedDrRestoreAttestation = {
                    statement,
                    attestationHash,
                    signature,
                    signerKeyId,
                    signerPublicKey,
                }
                return yield* repo.createRestoreAttestation({
                    organizationId,
                    manifestId,
                    restoreNodeId: statement.restoreNodeId,
                    drillId: statement.drillId ?? null,
                    status: statement.outcome,
                    attestation: signed,
                    attestationHash,
                    signature,
                    signerKeyId,
                    signerPublicKey,
                    verified: true,
                    verifiedAt: now,
                    createdAt: now,
                })
            })
        }

        publishSignedManifest(
            input: DrPublishManifestInput
        ): ReturnType<DrReplicationShape['publishSignedManifest']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const repo = yield* DrReplicationRepository
                const signer = yield* DrSignerPort
                const roster = yield* DrRosterManifestPort
                const mesh = yield* DrMeshPeerTransferPort
                const clock = yield* DrClockPort
                const now = clock.now()

                const shardInputs = new Map<
                    number,
                    DrPublishManifestInput['shards'][number]
                >()
                for (const shard of input.shards) {
                    if (!(shard.bytes instanceof Uint8Array)) {
                        return yield* Effect.fail(
                            new FleetInvalid({
                                reason: `Shard ${String(shard.shardIndex)} is missing its byte payload.`,
                            })
                        )
                    }
                    if (shard.bytes.byteLength !== shard.sizeBytes) {
                        return yield* Effect.fail(
                            new FleetInvalid({
                                reason: `Shard ${String(shard.shardIndex)} sizeBytes does not match its byte payload.`,
                            })
                        )
                    }
                    if (!verifyBytesChecksum(shard.bytes, shard.checksum)) {
                        return yield* Effect.fail(
                            new DrShardChecksumMismatch({
                                manifestId: null,
                                shardIndex: shard.shardIndex,
                                peerNodeId: null,
                                expectedChecksum: shard.checksum,
                                actualChecksum: checksumHex(shard.bytes),
                                reason: 'Provided shard bytes do not match the declared checksum.',
                            })
                        )
                    }
                    shardInputs.set(shard.shardIndex, shard)
                }
                let body: DrManifestBody
                try {
                    body = parseDrManifestBody({
                        snapshotId: input.snapshotId,
                        sourceNodeId: input.sourceNodeId,
                        createdAt: input.createdAt ?? now.toISOString(),
                        ...(input.expiresAt === undefined
                            ? {}
                            : { expiresAt: input.expiresAt }),
                        encryption: input.encryption,
                        shards: input.shards.map((shard) => ({
                            shardIndex: shard.shardIndex,
                            totalShards: shard.totalShards,
                            checksum: shard.checksum,
                            sizeBytes: shard.sizeBytes,
                            ...(shard.path === undefined
                                ? {}
                                : { path: shard.path }),
                        })),
                    })
                } catch (error) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason:
                                error instanceof Error
                                    ? error.message
                                    : 'Invalid snapshot manifest.',
                        })
                    )
                }
                const payload = canonicalDrManifestBody(body)
                const manifestHash = drManifestHash(body)
                const signature = yield* signer.sign(payload)
                const signerKeyId = yield* signer.keyId()
                const signerPublicKey = yield* signer.publicKey()
                const signatureOk = yield* signer.verify({
                    message: payload,
                    signature,
                    publicKeyPem: signerPublicKey,
                })
                if (!signatureOk) {
                    return yield* Effect.fail(
                        new DrManifestSignatureInvalid({
                            code: DR_MANIFEST_SIGNATURE_INVALID_CODE,
                            reason: 'Signer produced a manifest signature that does not verify.',
                            snapshotId: body.snapshotId,
                        })
                    )
                }
                const signed: SignedDrManifest = {
                    body,
                    manifestHash,
                    signature,
                    signerKeyId,
                    signerPublicKey,
                }
                const rosterSettingKey =
                    input.rosterSettingKey ??
                    `${DR_MANIFEST_SETTING_PREFIX}${body.snapshotId}`
                const manifestRecord = yield* repo.createManifest({
                    organizationId,
                    snapshotId: body.snapshotId,
                    sourceNodeId: body.sourceNodeId,
                    manifest: signed,
                    manifestHash,
                    signature,
                    signerKeyId,
                    signerPublicKey,
                    rosterSettingKey,
                    status: 'active',
                    createdBy: input.createdBy ?? null,
                    rowVersion: 1,
                    createdAt: now,
                    updatedAt: now,
                })
                yield* roster.publish({
                    organizationId,
                    record: {
                        key: rosterSettingKey,
                        snapshotId: body.snapshotId,
                        schemaVersion: 1,
                        manifestHash,
                        signature,
                        signerKeyId,
                        manifest: signed,
                    },
                })
                const plan = planShardPlacement({
                    shardIndexes: body.shards.map((shard) => shard.shardIndex),
                    peers: input.peerNodeIds,
                    replicationFactor: input.replicationFactor ?? 2,
                })
                if (!plan.ok) {
                    return yield* Effect.fail(
                        new DrShardPlacementRefused({
                            code: plan.reason,
                            dependency: 'mesh-peer-transfer',
                            manualPath: DR_REPLICATION_MANUAL_PATH,
                            reason: plan.detail,
                        })
                    )
                }
                const replicas: DrShardReplicaRecord[] = []
                let firstFailure:
                    DrPeerTransferRefused | DrShardChecksumMismatch | null =
                    null
                for (const placement of plan.placements) {
                    const shard = shardInputs.get(placement.shardIndex)
                    if (shard === undefined) continue
                    for (const peerNodeId of placement.peers) {
                        const result = yield* mesh.sendShard({
                            organizationId,
                            manifestId: manifestRecord.id,
                            snapshotId: body.snapshotId,
                            shardIndex: placement.shardIndex,
                            totalShards: shard.totalShards,
                            checksum: shard.checksum,
                            bytes: shard.bytes,
                            peerNodeId,
                        })
                        let status: DrShardStatus = 'missing'
                        let lastVerifiedAt: Date | null = null
                        if (result.ok) {
                            if (
                                result.checksum !== shard.checksum ||
                                result.sizeBytes !== shard.sizeBytes
                            ) {
                                status = 'corrupt'
                                firstFailure ??= new DrShardChecksumMismatch({
                                    manifestId: manifestRecord.id,
                                    shardIndex: placement.shardIndex,
                                    peerNodeId,
                                    expectedChecksum: shard.checksum,
                                    actualChecksum: result.checksum,
                                    reason: 'Peer acknowledged a different shard checksum or size.',
                                })
                            } else {
                                status = 'stored'
                                lastVerifiedAt = now
                            }
                        } else
                            firstFailure ??= new DrPeerTransferRefused({
                                code: result.code,
                                peerNodeId,
                                dependency:
                                    result.dependency ??
                                    `mesh-peer:${peerNodeId}`,
                                manualPath:
                                    result.manualPath ??
                                    DR_REPLICATION_MANUAL_PATH,
                                reason: result.reason,
                            })
                        const replica = yield* repo.upsertShardReplica({
                            organizationId,
                            manifestId: manifestRecord.id,
                            shardIndex: placement.shardIndex,
                            totalShards: shard.totalShards,
                            peerNodeId,
                            checksum: shard.checksum,
                            sizeBytes: shard.sizeBytes,
                            status,
                            attempts: 1,
                            lastVerifiedAt,
                            createdAt: now,
                            updatedAt: now,
                        })
                        replicas.push(replica)
                    }
                }
                if (firstFailure !== null) {
                    return yield* Effect.fail(firstFailure)
                }
                return {
                    manifest: toManifestView(manifestRecord),
                    replicas: replicas.map(toShardReplicaView),
                }
            })
        }

        listManifests(
            query: {
                readonly status?: DrManifestStatus
                readonly limit?: number
            } = {}
        ): ReturnType<DrReplicationShape['listManifests']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const repo = yield* DrReplicationRepository
                const rows = yield* repo.listManifests({
                    organizationId,
                    ...(query.status === undefined
                        ? {}
                        : { status: query.status }),
                    limit: query.limit ?? 50,
                })
                return rows.map(toManifestView)
            })
        }

        getManifest(
            manifestId: string
        ): ReturnType<DrReplicationShape['getManifest']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const repo = yield* DrReplicationRepository
                const row = yield* repo.getManifest(organizationId, manifestId)
                if (row === null) {
                    return yield* Effect.fail(
                        new DrManifestNotFound({
                            manifestId,
                            snapshotId: null,
                            reason: `Manifest ${manifestId} was not found for the tenant.`,
                        })
                    )
                }
                return toManifestView(row)
            })
        }

        repairShards(
            manifestId: string
        ): ReturnType<DrReplicationShape['repairShards']> {
            return Effect.gen({ self: this }, function* () {
                const organizationId = currentOrganizationId()
                const repo = yield* DrReplicationRepository
                const mesh = yield* DrMeshPeerTransferPort
                const clock = yield* DrClockPort
                const now = clock.now()
                const manifestRecord = yield* repo.getManifest(
                    organizationId,
                    manifestId
                )
                if (manifestRecord === null) {
                    return yield* Effect.fail(
                        new DrManifestNotFound({
                            manifestId,
                            snapshotId: null,
                            reason: `Manifest ${manifestId} was not found for the tenant.`,
                        })
                    )
                }
                const manifest = yield* parseStoredManifest(manifestRecord)
                const replicas = yield* repo.listShardReplicas(
                    organizationId,
                    manifestId
                )
                const byShard = new Map<number, DrShardReplicaRecord[]>()
                for (const replica of replicas) {
                    const list = byShard.get(replica.shardIndex) ?? []
                    list.push(replica)
                    byShard.set(replica.shardIndex, list)
                }
                const targets: {
                    readonly descriptor: DrManifestBody['shards'][number]
                    readonly source: DrShardReplicaRecord
                    readonly target: DrShardReplicaRecord
                }[] = []
                for (const descriptor of manifest.body.shards) {
                    const list = byShard.get(descriptor.shardIndex) ?? []
                    if (list.length === 0) {
                        return yield* Effect.fail(
                            new DrRepairSourceUnavailable({
                                manifestId,
                                shardIndex: descriptor.shardIndex,
                                dependency: `mesh-peer:shard-${String(descriptor.shardIndex)}`,
                                manualPath: DR_REPLICATION_MANUAL_PATH,
                                reason: `No peer replica is recorded for shard ${String(descriptor.shardIndex)}.`,
                            })
                        )
                    }
                    const healthy = list.filter(
                        (replica) =>
                            replica.status === 'stored' &&
                            replica.checksum === descriptor.checksum &&
                            replica.sizeBytes === descriptor.sizeBytes
                    )
                    const bad = list.filter(
                        (replica) =>
                            replica.status !== 'stored' ||
                            replica.checksum !== descriptor.checksum ||
                            replica.sizeBytes !== descriptor.sizeBytes
                    )
                    if (bad.length === 0) continue
                    if (healthy.length === 0) {
                        return yield* Effect.fail(
                            new DrRepairSourceUnavailable({
                                manifestId,
                                shardIndex: descriptor.shardIndex,
                                dependency: `mesh-peer:shard-${String(descriptor.shardIndex)}`,
                                manualPath: DR_REPLICATION_MANUAL_PATH,
                                reason: `No healthy stored source peer holds shard ${String(descriptor.shardIndex)}.`,
                            })
                        )
                    }
                    for (const target of bad) {
                        const source =
                            healthy.find(
                                (candidate) =>
                                    candidate.peerNodeId !== target.peerNodeId
                            ) ?? healthy[0]
                        if (source === undefined) continue
                        targets.push({ descriptor, source, target })
                    }
                }

                const jobs: DrRepairJobRecord[] = []
                let repaired = 0
                for (const { descriptor, source, target } of targets) {
                    const job = yield* repo.createRepairJob({
                        organizationId,
                        manifestId,
                        shardIndex: descriptor.shardIndex,
                        sourcePeerId: source.peerNodeId,
                        targetPeerId: target.peerNodeId,
                        status: 'queued',
                        attempts: 0,
                        lastError: null,
                        rowVersion: 1,
                        createdAt: now,
                        updatedAt: now,
                    })
                    yield* repo.updateRepairJob({
                        organizationId,
                        id: job.id,
                        patch: {
                            status: 'running',
                            attempts: 1,
                            updatedAt: now,
                        },
                    })
                    const fetched = yield* mesh.fetchShard({
                        organizationId,
                        manifestId,
                        snapshotId: manifest.body.snapshotId,
                        shardIndex: descriptor.shardIndex,
                        checksum: descriptor.checksum,
                        peerNodeId: source.peerNodeId,
                    })
                    if (!fetched.ok) {
                        const failedJob = yield* repo.updateRepairJob({
                            organizationId,
                            id: job.id,
                            patch: {
                                status: 'failed',
                                lastError: fetched.reason,
                                attempts: 1,
                                updatedAt: now,
                            },
                        })
                        if (failedJob !== null) jobs.push(failedJob)
                        return yield* Effect.fail(
                            new DrPeerTransferRefused({
                                code: fetched.code,
                                peerNodeId: source.peerNodeId,
                                dependency:
                                    fetched.dependency ??
                                    `mesh-peer:${source.peerNodeId}`,
                                manualPath:
                                    fetched.manualPath ??
                                    DR_REPLICATION_MANUAL_PATH,
                                reason: fetched.reason,
                            })
                        )
                    }
                    if (fetched.bytes === undefined) {
                        const failedJob = yield* repo.updateRepairJob({
                            organizationId,
                            id: job.id,
                            patch: {
                                status: 'failed',
                                lastError: 'Peer returned no shard bytes.',
                                attempts: 1,
                                updatedAt: now,
                            },
                        })
                        if (failedJob !== null) jobs.push(failedJob)
                        return yield* Effect.fail(
                            new DrShardMissing({
                                code: 'dr_shard_missing',
                                manifestId,
                                shardIndex: descriptor.shardIndex,
                                peerNodeId: source.peerNodeId,
                                dependency: `mesh-peer:${source.peerNodeId}`,
                                manualPath: DR_REPLICATION_MANUAL_PATH,
                                reason: 'Peer acknowledged the shard but returned no bytes.',
                            })
                        )
                    }
                    const actualChecksum = checksumHex(fetched.bytes)
                    if (actualChecksum !== descriptor.checksum) {
                        yield* repo.updateRepairJob({
                            organizationId,
                            id: job.id,
                            patch: {
                                status: 'failed',
                                lastError:
                                    'Fetched source shard checksum mismatch.',
                                attempts: 1,
                                updatedAt: now,
                            },
                        })
                        yield* repo.updateShardReplica({
                            organizationId,
                            id: source.id,
                            patch: { status: 'corrupt', updatedAt: now },
                        })
                        return yield* Effect.fail(
                            new DrShardChecksumMismatch({
                                manifestId,
                                shardIndex: descriptor.shardIndex,
                                peerNodeId: source.peerNodeId,
                                expectedChecksum: descriptor.checksum,
                                actualChecksum,
                                reason: 'Fetched source shard checksum does not match the manifest.',
                            })
                        )
                    }
                    const sent = yield* mesh.sendShard({
                        organizationId,
                        manifestId,
                        snapshotId: manifest.body.snapshotId,
                        shardIndex: descriptor.shardIndex,
                        totalShards: descriptor.totalShards,
                        checksum: descriptor.checksum,
                        bytes: fetched.bytes,
                        peerNodeId: target.peerNodeId,
                    })
                    if (!sent.ok) {
                        yield* repo.updateShardReplica({
                            organizationId,
                            id: target.id,
                            patch: {
                                status: 'missing',
                                attempts: target.attempts + 1,
                                updatedAt: now,
                            },
                        })
                        const failedJob = yield* repo.updateRepairJob({
                            organizationId,
                            id: job.id,
                            patch: {
                                status: 'failed',
                                lastError: sent.reason,
                                attempts: 1,
                                updatedAt: now,
                            },
                        })
                        if (failedJob !== null) jobs.push(failedJob)
                        return yield* Effect.fail(
                            new DrPeerTransferRefused({
                                code: sent.code,
                                peerNodeId: target.peerNodeId,
                                dependency:
                                    sent.dependency ??
                                    `mesh-peer:${target.peerNodeId}`,
                                manualPath:
                                    sent.manualPath ??
                                    DR_REPLICATION_MANUAL_PATH,
                                reason: sent.reason,
                            })
                        )
                    }
                    if (
                        sent.checksum !== descriptor.checksum ||
                        sent.sizeBytes !== descriptor.sizeBytes
                    ) {
                        yield* repo.updateShardReplica({
                            organizationId,
                            id: target.id,
                            patch: {
                                status: 'corrupt',
                                attempts: target.attempts + 1,
                                updatedAt: now,
                            },
                        })
                        yield* repo.updateRepairJob({
                            organizationId,
                            id: job.id,
                            patch: {
                                status: 'failed',
                                lastError:
                                    'Repair transfer acknowledgement checksum mismatch.',
                                attempts: 1,
                                updatedAt: now,
                            },
                        })
                        return yield* Effect.fail(
                            new DrShardChecksumMismatch({
                                manifestId,
                                shardIndex: descriptor.shardIndex,
                                peerNodeId: target.peerNodeId,
                                expectedChecksum: descriptor.checksum,
                                actualChecksum: sent.checksum,
                                reason: 'Repair transfer acknowledgement checksum does not match the manifest.',
                            })
                        )
                    }
                    yield* repo.updateShardReplica({
                        organizationId,
                        id: target.id,
                        patch: {
                            status: 'stored',
                            attempts: target.attempts + 1,
                            lastVerifiedAt: now,
                            updatedAt: now,
                        },
                    })
                    const completed = yield* repo.updateRepairJob({
                        organizationId,
                        id: job.id,
                        patch: {
                            status: 'completed',
                            attempts: 1,
                            lastError: null,
                            rowVersion: job.rowVersion + 1,
                            updatedAt: now,
                        },
                    })
                    if (completed !== null) jobs.push(completed)
                    repaired += 1
                }
                const finalReplicas = yield* repo.listShardReplicas(
                    organizationId,
                    manifestId
                )
                return {
                    manifestId,
                    repaired,
                    jobs: jobs.map(toRepairJobView),
                    replicas: finalReplicas.map(toShardReplicaView),
                }
            })
        }

        attestRestore(
            input: DrAttestRestoreInput
        ): ReturnType<DrReplicationShape['attestRestore']> {
            return Effect.gen({ self: this }, function* () {
                const organizationId = currentOrganizationId()
                const repo = yield* DrReplicationRepository
                const clock = yield* DrClockPort
                const now = clock.now()
                const manifestRecord = yield* repo.getManifest(
                    organizationId,
                    input.manifestId
                )
                if (manifestRecord === null) {
                    return yield* Effect.fail(
                        new DrManifestNotFound({
                            manifestId: input.manifestId,
                            snapshotId: null,
                            reason: `Manifest ${input.manifestId} was not found for the tenant.`,
                        })
                    )
                }
                const manifest = yield* parseStoredManifest(manifestRecord)
                const expected = new Map(
                    manifest.body.shards.map((shard) => [
                        shard.shardIndex,
                        shard,
                    ])
                )
                const seen = new Set<number>()
                for (const entry of input.shardChecksums) {
                    const descriptor = expected.get(entry.shardIndex)
                    if (descriptor === undefined) {
                        return yield* Effect.fail(
                            new DrRestoreAttestationInvalid({
                                code: DR_RESTORE_ATTESTATION_INVALID_CODE,
                                manifestId: input.manifestId,
                                restoreNodeId: input.restoreNodeId,
                                reason: `Shard ${String(entry.shardIndex)} is not part of the manifest.`,
                            })
                        )
                    }
                    if (seen.has(entry.shardIndex)) {
                        return yield* Effect.fail(
                            new DrRestoreAttestationInvalid({
                                code: DR_RESTORE_ATTESTATION_INVALID_CODE,
                                manifestId: input.manifestId,
                                restoreNodeId: input.restoreNodeId,
                                reason: `Shard ${String(entry.shardIndex)} appears more than once.`,
                            })
                        )
                    }
                    if (entry.checksum !== descriptor.checksum) {
                        return yield* Effect.fail(
                            new DrRestoreAttestationInvalid({
                                code: DR_RESTORE_ATTESTATION_INVALID_CODE,
                                manifestId: input.manifestId,
                                restoreNodeId: input.restoreNodeId,
                                reason: `Shard ${String(entry.shardIndex)} checksum does not match the manifest.`,
                            })
                        )
                    }
                    seen.add(entry.shardIndex)
                }
                const missing = [...expected.keys()]
                    .filter((index) => !seen.has(index))
                    .sort((left, right) => left - right)
                if (missing.length > 0) {
                    return yield* Effect.fail(
                        new DrRestoreAttestationInvalid({
                            code: DR_RESTORE_ATTESTATION_INVALID_CODE,
                            manifestId: input.manifestId,
                            restoreNodeId: input.restoreNodeId,
                            reason: `Restore evidence is missing shards: ${missing.join(', ')}.`,
                        })
                    )
                }
                const row = yield* this.persistVerifiedAttestation(
                    organizationId,
                    manifestRecord.id,
                    {
                        manifestHash: manifest.manifestHash,
                        restoreNodeId: input.restoreNodeId,
                        ...(input.drillId === undefined
                            ? {}
                            : { drillId: input.drillId }),
                        shardChecksums: input.shardChecksums,
                        startedAt: input.startedAt,
                        finishedAt: input.finishedAt,
                        outcome: input.outcome,
                    },
                    now
                )
                return toRestoreAttestationView(row)
            })
        }

        listAttestations(query: {
            readonly manifestId: string
            readonly limit?: number
        }): ReturnType<DrReplicationShape['listAttestations']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const repo = yield* DrReplicationRepository
                const rows = yield* repo.listRestoreAttestations(
                    organizationId,
                    query.manifestId,
                    query.limit ?? 50
                )
                return rows.map(toRestoreAttestationView)
            })
        }

        createRecoveryKit(
            input: DrCreateRecoveryKitInput
        ): ReturnType<DrReplicationShape['createRecoveryKit']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const repo = yield* DrReplicationRepository
                const seal = yield* DrSecretSealPort
                const clock = yield* DrClockPort
                const now = clock.now()
                if (
                    !Number.isInteger(input.threshold) ||
                    input.threshold < 2 ||
                    input.threshold > 255
                ) {
                    return yield* Effect.fail(
                        new DrRecoveryKitInvalid({
                            reason: 'Recovery kit threshold must be an integer in 2..255.',
                        })
                    )
                }
                if (
                    !Number.isInteger(input.totalShares) ||
                    input.totalShares < input.threshold ||
                    input.totalShares > 255
                ) {
                    return yield* Effect.fail(
                        new DrRecoveryKitInvalid({
                            reason: 'Recovery kit totalShares must be >= threshold and <= 255.',
                        })
                    )
                }
                if (
                    !Array.isArray(input.custodians) ||
                    input.custodians.length !== input.totalShares
                ) {
                    return yield* Effect.fail(
                        new DrRecoveryKitInvalid({
                            reason: 'One custodian must be supplied per recovery share.',
                        })
                    )
                }
                const custodians: string[] = []
                const seenCustodians = new Set<string>()
                for (const rawCustodian of input.custodians) {
                    if (typeof rawCustodian !== 'string') {
                        return yield* Effect.fail(
                            new DrRecoveryKitInvalid({
                                reason: 'Recovery custodians must be non-empty strings.',
                            })
                        )
                    }
                    const custodian = rawCustodian.trim()
                    if (custodian.length === 0 || custodian.length > 200) {
                        return yield* Effect.fail(
                            new DrRecoveryKitInvalid({
                                reason: 'Recovery custodians must be non-empty 1..200 character strings.',
                            })
                        )
                    }
                    if (seenCustodians.has(custodian)) {
                        return yield* Effect.fail(
                            new DrRecoveryKitInvalid({
                                reason: `Duplicate recovery custodian: ${custodian}.`,
                            })
                        )
                    }
                    seenCustodians.add(custodian)
                    custodians.push(custodian)
                }
                if (
                    typeof input.kitId !== 'string' ||
                    input.kitId.length === 0 ||
                    input.kitId.length > 200
                ) {
                    return yield* Effect.fail(
                        new DrRecoveryKitInvalid({
                            reason: 'Recovery kit id must be a 1..200 character string.',
                        })
                    )
                }
                if (
                    !(input.secret instanceof Uint8Array) ||
                    input.secret.length === 0
                ) {
                    return yield* Effect.fail(
                        new DrRecoveryKitInvalid({
                            reason: 'Recovery secret must be non-empty bytes.',
                        })
                    )
                }
                let shares: ShamirShare[]
                try {
                    shares = splitSecret(
                        input.secret,
                        input.threshold,
                        input.totalShares
                    )
                } catch (error) {
                    return yield* Effect.fail(
                        new DrRecoveryKitInvalid({
                            reason:
                                error instanceof Error
                                    ? error.message
                                    : 'Recovery secret could not be split.',
                        })
                    )
                }
                const sealed = yield* Effect.forEach(shares, (share) =>
                    seal.seal(encodeBase64(share.value))
                )
                const kitRecord = yield* repo.createRecoveryKit({
                    organizationId,
                    kitId: input.kitId,
                    threshold: input.threshold,
                    totalShares: input.totalShares,
                    secretFingerprint: checksumHex(input.secret),
                    status: 'active',
                    createdBy: input.createdBy ?? null,
                    rowVersion: 1,
                    createdAt: now,
                    updatedAt: now,
                })
                const shareRows = yield* repo.createRecoveryShares(
                    shares.map((share, index) => ({
                        organizationId,
                        kitId: kitRecord.id,
                        shareIndex: share.index,
                        custodian:
                            custodians[index] ?? custodians[0] ?? 'custodian',
                        shareSealed: sealed[index] ?? '',
                        shareChecksum: checksumHex(share.value),
                        status: 'active' as const,
                        collectedAt: null,
                        createdAt: now,
                    }))
                )
                return toRecoveryKitView(kitRecord, shareRows)
            })
        }

        listRecoveryKits(
            query: { readonly limit?: number } = {}
        ): ReturnType<DrReplicationShape['listRecoveryKits']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const repo = yield* DrReplicationRepository
                const kits = yield* repo.listRecoveryKits({
                    organizationId,
                    limit: query.limit ?? 50,
                })
                const views: DrRecoveryKitView[] = []
                for (const kit of kits) {
                    const shares = yield* repo.listRecoveryShares(
                        organizationId,
                        kit.id
                    )
                    views.push(toRecoveryKitView(kit, shares))
                }
                return views
            })
        }

        recoverFromKit(
            input: DrRecoverFromKitInput
        ): ReturnType<DrReplicationShape['recoverFromKit']> {
            return Effect.gen(function* () {
                const organizationId = currentOrganizationId()
                const repo = yield* DrReplicationRepository
                const seal = yield* DrSecretSealPort
                const clock = yield* DrClockPort
                const now = clock.now()
                const kit = yield* repo.findRecoveryKitByKitId(
                    organizationId,
                    input.kitId
                )
                if (kit === null) {
                    return yield* Effect.fail(
                        new DrRecoveryKitUnavailable({
                            kitId: input.kitId,
                            dependency: `recovery-kit:${input.kitId}`,
                            manualPath: DR_REPLICATION_MANUAL_PATH,
                            reason: 'Recovery kit was not found for the tenant.',
                        })
                    )
                }
                if (kit.status !== 'active') {
                    return yield* Effect.fail(
                        new DrRecoveryKitUnavailable({
                            kitId: input.kitId,
                            dependency: `recovery-kit:${input.kitId}`,
                            manualPath: DR_REPLICATION_MANUAL_PATH,
                            reason: `Recovery kit is ${kit.status}.`,
                        })
                    )
                }
                const shares = yield* repo.listRecoveryShares(
                    organizationId,
                    kit.id
                )
                let requested: Set<number> | null = null
                if (input.shareIndexes !== undefined) {
                    if (!Array.isArray(input.shareIndexes)) {
                        return yield* Effect.fail(
                            new DrRecoveryShareInvalid({
                                kitId: kit.kitId,
                                shareIndex: 0,
                                reason: 'Recovery shareIndexes must be an array.',
                            })
                        )
                    }
                    const knownShares = new Map(
                        shares.map((share) => [share.shareIndex, share])
                    )
                    const requestedSet = new Set<number>()
                    for (const rawIndex of input.shareIndexes) {
                        if (
                            typeof rawIndex !== 'number' ||
                            !Number.isInteger(rawIndex) ||
                            rawIndex < 0 ||
                            rawIndex > 254
                        ) {
                            return yield* Effect.fail(
                                new DrRecoveryShareInvalid({
                                    kitId: kit.kitId,
                                    shareIndex:
                                        typeof rawIndex === 'number'
                                            ? rawIndex
                                            : 0,
                                    reason: 'Recovery share index must be an integer in 0..254.',
                                })
                            )
                        }
                        if (requestedSet.has(rawIndex)) {
                            return yield* Effect.fail(
                                new DrRecoveryShareInvalid({
                                    kitId: kit.kitId,
                                    shareIndex: rawIndex,
                                    reason: 'Recovery share indexes must be unique.',
                                })
                            )
                        }
                        if (!knownShares.has(rawIndex)) {
                            return yield* Effect.fail(
                                new DrRecoveryShareInvalid({
                                    kitId: kit.kitId,
                                    shareIndex: rawIndex,
                                    reason: 'Recovery share index is not part of this kit.',
                                })
                            )
                        }
                        requestedSet.add(rawIndex)
                    }
                    requested = requestedSet
                }
                const selected = shares
                    .filter(
                        (share) =>
                            share.status !== 'revoked' &&
                            (requested === null ||
                                requested.has(share.shareIndex))
                    )
                    .sort((left, right) => left.shareIndex - right.shareIndex)
                if (selected.length < kit.threshold) {
                    return yield* Effect.fail(
                        new DrRecoveryThresholdNotMet({
                            kitId: kit.kitId,
                            threshold: kit.threshold,
                            provided: selected.length,
                            reason: 'Not enough active shares were collected.',
                        })
                    )
                }
                const used = selected.slice(0, kit.threshold)
                const shamirShares: ShamirShare[] = []
                for (const share of used) {
                    const plaintext = yield* seal.open(share.shareSealed)
                    const bytes = decodeBase64(plaintext)
                    if (!verifyBytesChecksum(bytes, share.shareChecksum)) {
                        return yield* Effect.fail(
                            new DrRecoveryShareInvalid({
                                kitId: kit.kitId,
                                shareIndex: share.shareIndex,
                                reason: 'Recovery share checksum does not match its stored checksum.',
                            })
                        )
                    }
                    shamirShares.push({
                        index: share.shareIndex,
                        value: bytes,
                    })
                }
                let secret: Uint8Array
                try {
                    secret = combineShares(shamirShares, kit.threshold)
                } catch (error) {
                    return yield* Effect.fail(
                        new DrRecoveryShareInvalid({
                            kitId: kit.kitId,
                            shareIndex: used[0]?.shareIndex ?? 0,
                            reason:
                                error instanceof Error
                                    ? error.message
                                    : 'Recovery shares could not be combined.',
                        })
                    )
                }
                const fingerprint = checksumHex(secret)
                if (fingerprint !== kit.secretFingerprint) {
                    return yield* Effect.fail(
                        new DrRecoveryShareInvalid({
                            kitId: kit.kitId,
                            shareIndex: used[0]?.shareIndex ?? 0,
                            reason: 'Combined secret does not match the kit fingerprint.',
                        })
                    )
                }
                for (const share of used) {
                    yield* repo.updateRecoveryShare({
                        organizationId,
                        id: share.id,
                        status: 'collected',
                        collectedAt: now,
                    })
                }
                return {
                    kitId: kit.kitId,
                    secretFingerprint: kit.secretFingerprint,
                    secret,
                    collectedShareIndexes: used.map(
                        (share) => share.shareIndex
                    ),
                }
            })
        }

        freshNodeRestore(
            input: DrFreshNodeRestoreServiceInput
        ): ReturnType<DrReplicationShape['freshNodeRestore']> {
            return Effect.gen({ self: this }, function* () {
                const organizationId = currentOrganizationId()
                const repo = yield* DrReplicationRepository
                const roster = yield* DrRosterManifestPort
                const mesh = yield* DrMeshPeerTransferPort
                const clock = yield* DrClockPort
                const now = clock.now()
                let manifestRecord: DrManifestRecord | null = null
                if (input.manifestId !== undefined) {
                    manifestRecord = yield* repo.getManifest(
                        organizationId,
                        input.manifestId
                    )
                    if (manifestRecord === null) {
                        return yield* Effect.fail(
                            new DrManifestNotFound({
                                manifestId: input.manifestId,
                                snapshotId: input.snapshotId ?? null,
                                reason: `Manifest ${input.manifestId} was not found for the tenant.`,
                            })
                        )
                    }
                }
                const snapshotId =
                    input.snapshotId ?? manifestRecord?.snapshotId
                if (snapshotId === undefined) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: 'manifestId or snapshotId is required.',
                        })
                    )
                }
                if (manifestRecord === null) {
                    manifestRecord = yield* repo.getManifestBySnapshot(
                        organizationId,
                        snapshotId
                    )
                    if (manifestRecord === null) {
                        return yield* Effect.fail(
                            new DrManifestNotFound({
                                manifestId: null,
                                snapshotId,
                                reason: `Manifest for snapshot ${snapshotId} was not found for the tenant.`,
                            })
                        )
                    }
                }
                const rosterSettingKey = `${DR_MANIFEST_SETTING_PREFIX}${snapshotId}`
                const rosterRecord = yield* roster.read({
                    organizationId,
                    snapshotId,
                    key: rosterSettingKey,
                })
                if (rosterRecord === null) {
                    return yield* Effect.fail(
                        new DrManifestNotFound({
                            manifestId: manifestRecord.id,
                            snapshotId,
                            reason: `Signed manifest for snapshot ${snapshotId} was not found on the roster.`,
                        })
                    )
                }
                if (
                    rosterRecord.key !== rosterSettingKey ||
                    rosterRecord.snapshotId !== snapshotId ||
                    rosterRecord.manifestHash !== manifestRecord.manifestHash ||
                    rosterRecord.signature !== manifestRecord.signature ||
                    rosterRecord.signerKeyId !== manifestRecord.signerKeyId
                ) {
                    return yield* Effect.fail(
                        new DrManifestSignatureInvalid({
                            code: DR_MANIFEST_SIGNATURE_INVALID_CODE,
                            reason: 'Roster manifest record does not match the stored manifest.',
                            snapshotId,
                        })
                    )
                }
                let rosterManifest: SignedDrManifest
                try {
                    rosterManifest = parseSignedDrManifest(
                        rosterRecord.manifest
                    )
                } catch (error) {
                    return yield* Effect.fail(
                        new DrManifestSignatureInvalid({
                            code: DR_MANIFEST_SIGNATURE_INVALID_CODE,
                            reason:
                                error instanceof Error
                                    ? error.message
                                    : 'Roster manifest is malformed.',
                            snapshotId,
                        })
                    )
                }
                const verdict = verifySignedDrManifest(rosterManifest, {
                    now,
                    expectedKeyId: rosterRecord.signerKeyId,
                    expectedManifestHash: rosterRecord.manifestHash,
                })
                if (!verdict.ok) {
                    return yield* Effect.fail(
                        new DrManifestSignatureInvalid({
                            code: DR_MANIFEST_SIGNATURE_INVALID_CODE,
                            reason: verdict.detail,
                            snapshotId,
                        })
                    )
                }
                const replicas = yield* repo.listShardReplicas(
                    organizationId,
                    manifestRecord.id
                )
                const allowedPeers =
                    input.sourcePeerIds === undefined
                        ? null
                        : new Set(input.sourcePeerIds)
                const fetchedShards: {
                    readonly shardIndex: number
                    readonly peerNodeId: string
                    readonly checksum: string
                    readonly sizeBytes: number
                }[] = []
                for (const descriptor of rosterManifest.body.shards) {
                    const candidates = replicas
                        .filter(
                            (replica) =>
                                replica.shardIndex === descriptor.shardIndex &&
                                replica.status === 'stored' &&
                                replica.checksum === descriptor.checksum &&
                                replica.sizeBytes === descriptor.sizeBytes &&
                                (allowedPeers === null ||
                                    allowedPeers.has(replica.peerNodeId))
                        )
                        .sort((left, right) =>
                            left.peerNodeId.localeCompare(right.peerNodeId)
                        )
                    if (candidates.length === 0) {
                        return yield* Effect.fail(
                            new DrShardMissing({
                                code: 'dr_shard_missing',
                                manifestId: manifestRecord.id,
                                shardIndex: descriptor.shardIndex,
                                peerNodeId: null,
                                dependency: `mesh-peer:shard-${String(descriptor.shardIndex)}`,
                                manualPath: DR_REPLICATION_MANUAL_PATH,
                                reason: `No healthy stored peer replica is available for shard ${String(descriptor.shardIndex)}.`,
                            })
                        )
                    }
                    let fetchedForShard = false
                    let lastPeer: string | null = null
                    let lastReason = 'All source peers refused the shard.'
                    for (const candidate of candidates) {
                        lastPeer = candidate.peerNodeId
                        const result = yield* mesh.fetchShard({
                            organizationId,
                            manifestId: manifestRecord.id,
                            snapshotId,
                            shardIndex: descriptor.shardIndex,
                            checksum: descriptor.checksum,
                            peerNodeId: candidate.peerNodeId,
                        })
                        if (!result.ok) {
                            lastReason = result.reason
                            continue
                        }
                        if (result.bytes === undefined) {
                            lastReason =
                                'Peer acknowledged the shard but returned no bytes.'
                            continue
                        }
                        const actual = checksumHex(result.bytes)
                        if (
                            actual !== descriptor.checksum ||
                            result.bytes.byteLength !== descriptor.sizeBytes
                        ) {
                            return yield* Effect.fail(
                                new DrShardChecksumMismatch({
                                    manifestId: manifestRecord.id,
                                    shardIndex: descriptor.shardIndex,
                                    peerNodeId: candidate.peerNodeId,
                                    expectedChecksum: descriptor.checksum,
                                    actualChecksum: actual,
                                    reason: 'Fetched shard checksum or size does not match the manifest.',
                                })
                            )
                        }
                        fetchedShards.push({
                            shardIndex: descriptor.shardIndex,
                            peerNodeId: candidate.peerNodeId,
                            checksum: descriptor.checksum,
                            sizeBytes: descriptor.sizeBytes,
                        })
                        fetchedForShard = true
                        break
                    }
                    if (!fetchedForShard) {
                        return yield* Effect.fail(
                            new DrShardMissing({
                                code: 'dr_shard_missing',
                                manifestId: manifestRecord.id,
                                shardIndex: descriptor.shardIndex,
                                peerNodeId: lastPeer,
                                dependency:
                                    lastPeer === null
                                        ? `mesh-peer:shard-${String(descriptor.shardIndex)}`
                                        : `mesh-peer:${lastPeer}`,
                                manualPath: DR_REPLICATION_MANUAL_PATH,
                                reason: lastReason,
                            })
                        )
                    }
                }
                const requireAttestation = input.requireAttestation ?? true
                const plan = planFreshNodeRestore({
                    manifest: rosterManifest,
                    shards: fetchedShards.map((shard) => ({
                        shardIndex: shard.shardIndex,
                        checksum: shard.checksum,
                        sizeBytes: shard.sizeBytes,
                        sourcePeerId: shard.peerNodeId,
                    })),
                    restoreNodeId: input.restoreNodeId,
                    requireAttestation,
                })
                if (!plan.ok) {
                    if (plan.reason === 'missing_shards') {
                        return yield* Effect.fail(
                            new DrShardMissing({
                                code: 'dr_shard_missing',
                                manifestId: manifestRecord.id,
                                shardIndex:
                                    plan.missingShardIndexes?.[0] ?? null,
                                peerNodeId: null,
                                dependency: 'mesh-peer-transfer',
                                manualPath: DR_REPLICATION_MANUAL_PATH,
                                reason: plan.detail,
                            })
                        )
                    }
                    if (
                        plan.reason === 'shard_checksum_mismatch' ||
                        plan.reason === 'shard_size_mismatch'
                    ) {
                        return yield* Effect.fail(
                            new DrShardChecksumMismatch({
                                manifestId: manifestRecord.id,
                                shardIndex: 0,
                                peerNodeId: null,
                                expectedChecksum: rosterManifest.manifestHash,
                                actualChecksum: null,
                                reason: plan.detail,
                            })
                        )
                    }
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: plan.detail })
                    )
                }
                const finishedAt = clock.now().toISOString()
                const startedAt = input.startedAt ?? now.toISOString()
                const attestationRow = yield* this.persistVerifiedAttestation(
                    organizationId,
                    manifestRecord.id,
                    {
                        manifestHash: rosterManifest.manifestHash,
                        restoreNodeId: input.restoreNodeId,
                        ...(input.drillId === undefined
                            ? {}
                            : { drillId: input.drillId }),
                        shardChecksums: fetchedShards
                            .map((shard) => ({
                                shardIndex: shard.shardIndex,
                                checksum: shard.checksum,
                            }))
                            .sort(
                                (left, right) =>
                                    left.shardIndex - right.shardIndex
                            ),
                        startedAt,
                        finishedAt,
                        outcome: 'passed',
                    },
                    clock.now()
                )
                return {
                    manifestId: manifestRecord.id,
                    snapshotId,
                    manifestHash: rosterManifest.manifestHash,
                    restoreNodeId: input.restoreNodeId,
                    status: 'restored',
                    steps: plan.steps,
                    checks: plan.checks,
                    fetchedShards,
                    attestation: toRestoreAttestationView(attestationRow),
                }
            })
        }
    }
}
