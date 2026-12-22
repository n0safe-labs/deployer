import { Context, Effect } from 'effect'

import {
    decryptSecret,
    encryptSecret,
} from '@deployer/schema/codecs/codec-registry'
import type {
    DrManifestStatus,
    DrRecoveryKitStatus,
    DrRecoveryShareStatus,
    DrRepairStatus,
    DrRestoreStatus,
    DrShardStatus,
} from '@deployer/schema/global/fleet/dr-replication'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    DR_REPLICATION_MANUAL_PATH,
    DrSecretSealUnavailable,
    DrStorageFailure,
    type DrRosterUnavailable,
} from './dr-replication.errors'

import type { FleetDb } from '../../core/database/fleet-db'

/* -------------------------------------------------------------------------- */
/* Mesh peer shard transfer                                                    */
/* -------------------------------------------------------------------------- */

export type DrPeerSendShardInput = {
    readonly organizationId: string
    readonly manifestId: string
    readonly snapshotId: string
    readonly shardIndex: number
    readonly totalShards: number
    readonly checksum: string
    readonly bytes: Uint8Array
    readonly peerNodeId: string
}

export type DrPeerFetchShardInput = {
    readonly organizationId: string
    readonly manifestId: string
    readonly snapshotId: string
    readonly shardIndex: number
    readonly checksum: string
    readonly peerNodeId: string
}

export type DrPeerTransferResult =
    | {
          readonly ok: true
          readonly peerNodeId: string
          readonly shardIndex: number
          readonly checksum: string
          readonly sizeBytes: number
          readonly bytes?: Uint8Array
      }
    | {
          readonly ok: false
          readonly peerNodeId: string
          readonly shardIndex: number
          readonly code:
              | 'peer_unreachable'
              | 'transfer_refused'
              | 'shard_not_found'
              | 'checksum_mismatch'
          readonly reason: string
          readonly dependency?: string
          readonly manualPath?: string
      }

export type DrMeshPeerTransferPortShape = {
    readonly sendShard: (
        input: DrPeerSendShardInput
    ) => Effect.Effect<DrPeerTransferResult>
    readonly fetchShard: (
        input: DrPeerFetchShardInput
    ) => Effect.Effect<DrPeerTransferResult>
}

/** Sends/fetches snapshot shard bytes over the mesh peer transport. */
export class DrMeshPeerTransferPort extends Context.Service<
    DrMeshPeerTransferPort,
    DrMeshPeerTransferPortShape
>()('fleet/DrMeshPeerTransferPort') {}

/* -------------------------------------------------------------------------- */
/* Roster signed manifest setting                                              */
/* -------------------------------------------------------------------------- */

export type DrRosterManifestRecord = {
    readonly key: string
    readonly snapshotId: string
    readonly schemaVersion: 1
    readonly manifestHash: string
    readonly signature: string
    readonly signerKeyId: string
    readonly manifest: Record<string, unknown>
}

export type DrRosterManifestPortShape = {
    readonly publish: (input: {
        readonly organizationId: string
        readonly record: DrRosterManifestRecord
    }) => Effect.Effect<void, DrRosterUnavailable>
    readonly read: (input: {
        readonly organizationId: string
        readonly snapshotId: string
        readonly key: string
    }) => Effect.Effect<DrRosterManifestRecord | null, DrRosterUnavailable>
}

/** Publishes/reads the signed DR manifest setting (`dr.manifest.<snapshotId>`) on the roster. */
export class DrRosterManifestPort extends Context.Service<
    DrRosterManifestPort,
    DrRosterManifestPortShape
>()('fleet/DrRosterManifestPort') {}

/* -------------------------------------------------------------------------- */
/* Signer                                                                      */
/* -------------------------------------------------------------------------- */

export type DrSignerPortShape = {
    readonly sign: (message: string) => Effect.Effect<string>
    readonly verify: (input: {
        readonly message: string
        readonly signature: string
        readonly publicKeyPem: string
    }) => Effect.Effect<boolean>
    readonly keyId: () => Effect.Effect<string>
    readonly publicKey: () => Effect.Effect<string>
}

/** Ed25519 signer for manifests and restore attestations. */
export class DrSignerPort extends Context.Service<
    DrSignerPort,
    DrSignerPortShape
>()('fleet/DrSignerPort') {}

/* -------------------------------------------------------------------------- */
/* Clock                                                                       */
/* -------------------------------------------------------------------------- */

export type DrClockPortShape = {
    readonly now: () => Date
}

export class DrClockPort extends Context.Service<
    DrClockPort,
    DrClockPortShape
>()('fleet/DrClockPort') {
    static readonly live = class DrClockPortImpl implements DrClockPortShape {
        now(): Date {
            return new Date()
        }
    }
}

/* -------------------------------------------------------------------------- */
/* Secret seal                                                                 */
/* -------------------------------------------------------------------------- */

export type DrSecretSealPortShape = {
    readonly seal: (
        plaintext: string
    ) => Effect.Effect<string, DrSecretSealUnavailable>
    readonly open: (
        sealed: string
    ) => Effect.Effect<string, DrSecretSealUnavailable>
}

/** Seals/opens recovery shares; default live wraps the schema `encryptedText` codec. */
export class DrSecretSealPort extends Context.Service<
    DrSecretSealPort,
    DrSecretSealPortShape
>()('fleet/DrSecretSealPort') {
    static readonly live = class DrSecretSealPortImpl implements DrSecretSealPortShape {
        seal(plaintext: string): ReturnType<DrSecretSealPortShape['seal']> {
            return Effect.try({
                try: () => encryptSecret(plaintext),
                catch: (cause) =>
                    new DrSecretSealUnavailable({
                        dependency: 'secret-seal',
                        manualPath: DR_REPLICATION_MANUAL_PATH,
                        reason:
                            cause instanceof Error
                                ? cause.message
                                : 'Recovery share sealing failed.',
                    }),
            })
        }

        open(sealed: string): ReturnType<DrSecretSealPortShape['open']> {
            return Effect.try({
                try: () => decryptSecret(sealed),
                catch: (cause) =>
                    new DrSecretSealUnavailable({
                        dependency: 'secret-seal',
                        manualPath: DR_REPLICATION_MANUAL_PATH,
                        reason:
                            cause instanceof Error
                                ? cause.message
                                : 'Recovery share unsealing failed.',
                    }),
            })
        }
    }
}

/* -------------------------------------------------------------------------- */
/* Repository records and shape                                                */
/* -------------------------------------------------------------------------- */

export type DrManifestRecord = {
    readonly id: string
    readonly organizationId: string
    readonly snapshotId: string
    readonly sourceNodeId: string
    readonly manifest: Record<string, unknown>
    readonly manifestHash: string
    readonly signature: string
    readonly signerKeyId: string
    readonly signerPublicKey: string
    readonly rosterSettingKey: string | null
    readonly status: DrManifestStatus
    readonly createdBy: string | null
    readonly rowVersion: number
    readonly createdAt: Date
    readonly updatedAt: Date
}
export type NewDrManifestRecord = Omit<DrManifestRecord, 'id'>

export type DrShardReplicaRecord = {
    readonly id: string
    readonly organizationId: string
    readonly manifestId: string
    readonly shardIndex: number
    readonly totalShards: number
    readonly peerNodeId: string
    readonly checksum: string
    readonly sizeBytes: number
    readonly status: DrShardStatus
    readonly attempts: number
    readonly lastVerifiedAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
}
export type NewDrShardReplicaRecord = Omit<DrShardReplicaRecord, 'id'>
export type DrShardReplicaPatch = {
    readonly status?: DrShardStatus
    readonly attempts?: number
    readonly lastVerifiedAt?: Date | null
    readonly checksum?: string
    readonly sizeBytes?: number
    readonly updatedAt: Date
}

export type DrRepairJobRecord = {
    readonly id: string
    readonly organizationId: string
    readonly manifestId: string
    readonly shardIndex: number
    readonly sourcePeerId: string | null
    readonly targetPeerId: string
    readonly status: DrRepairStatus
    readonly attempts: number
    readonly lastError: string | null
    readonly rowVersion: number
    readonly createdAt: Date
    readonly updatedAt: Date
}
export type NewDrRepairJobRecord = Omit<DrRepairJobRecord, 'id'>
export type DrRepairJobPatch = {
    readonly status?: DrRepairStatus
    readonly attempts?: number
    readonly lastError?: string | null
    readonly rowVersion?: number
    readonly updatedAt: Date
}

export type DrRestoreAttestationRecord = {
    readonly id: string
    readonly organizationId: string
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
    readonly verifiedAt: Date | null
    readonly createdAt: Date
}
export type NewDrRestoreAttestationRecord = Omit<
    DrRestoreAttestationRecord,
    'id'
>

export type DrRecoveryKitRecord = {
    readonly id: string
    readonly organizationId: string
    readonly kitId: string
    readonly threshold: number
    readonly totalShares: number
    readonly secretFingerprint: string
    readonly status: DrRecoveryKitStatus
    readonly createdBy: string | null
    readonly rowVersion: number
    readonly createdAt: Date
    readonly updatedAt: Date
}
export type NewDrRecoveryKitRecord = Omit<DrRecoveryKitRecord, 'id'>

export type DrRecoveryShareRecord = {
    readonly id: string
    readonly organizationId: string
    readonly kitId: string
    readonly shareIndex: number
    readonly custodian: string
    readonly shareSealed: string
    readonly shareChecksum: string
    readonly status: DrRecoveryShareStatus
    readonly collectedAt: Date | null
    readonly createdAt: Date
}
export type NewDrRecoveryShareRecord = Omit<DrRecoveryShareRecord, 'id'>

export type DrReplicationRepositoryShape = {
    readonly createManifest: (
        input: NewDrManifestRecord
    ) => Effect.Effect<
        DrManifestRecord,
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly getManifest: (
        organizationId: string,
        manifestId: string
    ) => Effect.Effect<
        DrManifestRecord | null,
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly getManifestBySnapshot: (
        organizationId: string,
        snapshotId: string
    ) => Effect.Effect<
        DrManifestRecord | null,
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly listManifests: (filter: {
        readonly organizationId: string
        readonly status?: DrManifestStatus
        readonly limit?: number
    }) => Effect.Effect<
        DrManifestRecord[],
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly updateManifestStatus: (input: {
        readonly organizationId: string
        readonly id: string
        readonly status: DrManifestStatus
        readonly rosterSettingKey?: string | null
        readonly updatedAt: Date
    }) => Effect.Effect<
        DrManifestRecord | null,
        DrStorageFailure,
        FleetDb | DatabasePort
    >

    readonly upsertShardReplica: (
        input: NewDrShardReplicaRecord
    ) => Effect.Effect<
        DrShardReplicaRecord,
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly listShardReplicas: (
        organizationId: string,
        manifestId: string
    ) => Effect.Effect<
        DrShardReplicaRecord[],
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly updateShardReplica: (input: {
        readonly organizationId: string
        readonly id: string
        readonly patch: DrShardReplicaPatch
    }) => Effect.Effect<
        DrShardReplicaRecord | null,
        DrStorageFailure,
        FleetDb | DatabasePort
    >

    readonly createRepairJob: (
        input: NewDrRepairJobRecord
    ) => Effect.Effect<
        DrRepairJobRecord,
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly updateRepairJob: (input: {
        readonly organizationId: string
        readonly id: string
        readonly patch: DrRepairJobPatch
    }) => Effect.Effect<
        DrRepairJobRecord | null,
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly listRepairJobs: (
        organizationId: string,
        manifestId: string
    ) => Effect.Effect<
        DrRepairJobRecord[],
        DrStorageFailure,
        FleetDb | DatabasePort
    >

    readonly createRestoreAttestation: (
        input: NewDrRestoreAttestationRecord
    ) => Effect.Effect<
        DrRestoreAttestationRecord,
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly listRestoreAttestations: (
        organizationId: string,
        manifestId: string,
        limit?: number
    ) => Effect.Effect<
        DrRestoreAttestationRecord[],
        DrStorageFailure,
        FleetDb | DatabasePort
    >

    readonly createRecoveryKit: (
        input: NewDrRecoveryKitRecord
    ) => Effect.Effect<
        DrRecoveryKitRecord,
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly findRecoveryKitByKitId: (
        organizationId: string,
        kitId: string
    ) => Effect.Effect<
        DrRecoveryKitRecord | null,
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly listRecoveryKits: (filter: {
        readonly organizationId: string
        readonly limit?: number
    }) => Effect.Effect<
        DrRecoveryKitRecord[],
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly updateRecoveryKitStatus: (input: {
        readonly organizationId: string
        readonly id: string
        readonly status: DrRecoveryKitStatus
        readonly updatedAt: Date
    }) => Effect.Effect<
        DrRecoveryKitRecord | null,
        DrStorageFailure,
        FleetDb | DatabasePort
    >

    readonly createRecoveryShares: (
        inputs: readonly NewDrRecoveryShareRecord[]
    ) => Effect.Effect<
        DrRecoveryShareRecord[],
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly listRecoveryShares: (
        organizationId: string,
        kitId: string
    ) => Effect.Effect<
        DrRecoveryShareRecord[],
        DrStorageFailure,
        FleetDb | DatabasePort
    >
    readonly updateRecoveryShare: (input: {
        readonly organizationId: string
        readonly id: string
        readonly status: DrRecoveryShareStatus
        readonly collectedAt?: Date | null
    }) => Effect.Effect<
        DrRecoveryShareRecord | null,
        DrStorageFailure,
        FleetDb | DatabasePort
    >
}
