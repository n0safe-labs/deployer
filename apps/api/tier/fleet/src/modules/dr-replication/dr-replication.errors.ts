import { domainError } from '@n0safe-labs/effect-core'

/**
 * Manual recovery path named by DR refusals when a mesh peer or tool is
 * missing. Operators follow this path instead of treating a refusal as success.
 */
export const DR_REPLICATION_MANUAL_PATH =
    'docs/feature-wave/I07-integration.md#dr-replication-manual-recovery'

export const DR_SHARD_MISSING_CODE = 'dr_shard_missing'
export const DR_MANIFEST_SIGNATURE_INVALID_CODE =
    'dr_manifest_signature_invalid'
export const DR_RESTORE_ATTESTATION_INVALID_CODE =
    'dr_restore_attestation_invalid'

/** The manifest signature, hash, signer key, or validity window did not verify. */
export class DrManifestSignatureInvalid extends domainError(
    'DrManifestSignatureInvalid',
    'validation'
)<{
    readonly code: string
    readonly reason: string
    readonly snapshotId: string | null
}>() {
    override publicMessage() {
        return `${this.code}: ${this.reason}`
    }
}

/** A manifest (or its roster record) could not be found for the tenant. */
export class DrManifestNotFound extends domainError(
    'DrManifestNotFound',
    'not_found'
)<{
    readonly manifestId: string | null
    readonly snapshotId: string | null
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** No healthy peer holds the requested shard. Names the dependency and manual path. */
export class DrShardMissing extends domainError('DrShardMissing', 'not_found')<{
    readonly code: string
    readonly manifestId: string | null
    readonly shardIndex: number | null
    readonly peerNodeId: string | null
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        const shard =
            this.shardIndex === null
                ? 'shard'
                : `shard ${String(this.shardIndex)}`
        const peer =
            this.peerNodeId === null ? '' : ` from peer ${this.peerNodeId}`
        return `${this.code}: ${shard} is unavailable${peer}. ${this.reason} [dependency: ${this.dependency}; manual path: ${this.manualPath}]`
    }
}

/** A shard payload did not match its signed manifest checksum. */
export class DrShardChecksumMismatch extends domainError(
    'DrShardChecksumMismatch',
    'conflict'
)<{
    readonly manifestId: string | null
    readonly shardIndex: number
    readonly peerNodeId: string | null
    readonly expectedChecksum: string
    readonly actualChecksum: string | null
    readonly reason: string
}>() {
    override publicMessage() {
        return `dr_shard_checksum_mismatch: shard ${String(this.shardIndex)} checksum mismatch. ${this.reason}`
    }
}

/** A mesh peer refused or failed the shard transfer. */
export class DrPeerTransferRefused extends domainError(
    'DrPeerTransferRefused',
    'dependency_missing'
)<{
    readonly code: string
    readonly peerNodeId: string
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `${this.code}: peer ${this.peerNodeId} refused shard transfer. ${this.reason} [dependency: ${this.dependency}; manual path: ${this.manualPath}]`
    }
}

/** Shard placement could not be planned (no peers / invalid replication factor). */
export class DrShardPlacementRefused extends domainError(
    'DrShardPlacementRefused',
    'dependency_missing'
)<{
    readonly code: string
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `${this.code}: ${this.reason} [dependency: ${this.dependency}; manual path: ${this.manualPath}]`
    }
}

/** Repair was requested but no healthy stored source peer exists for a shard. */
export class DrRepairSourceUnavailable extends domainError(
    'DrRepairSourceUnavailable',
    'dependency_missing'
)<{
    readonly manifestId: string
    readonly shardIndex: number | null
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        const shard =
            this.shardIndex === null
                ? ''
                : ` for shard ${String(this.shardIndex)}`
        return `dr_repair_source_unavailable${shard}: ${this.reason} [dependency: ${this.dependency}; manual path: ${this.manualPath}]`
    }
}

/** Publishing or reading the signed manifest roster setting failed. */
export class DrRosterUnavailable extends domainError(
    'DrRosterUnavailable',
    'dependency_missing'
)<{
    readonly operation: 'publish' | 'read'
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `dr_roster_${this.operation}_unavailable: ${this.reason} [dependency: ${this.dependency}; manual path: ${this.manualPath}]`
    }
}

/** Recovery kit not found, revoked, or otherwise unavailable. */
export class DrRecoveryKitUnavailable extends domainError(
    'DrRecoveryKitUnavailable',
    'dependency_missing'
)<{
    readonly kitId: string
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `dr_recovery_kit_unavailable: kit ${this.kitId} unavailable. ${this.reason} [dependency: ${this.dependency}; manual path: ${this.manualPath}]`
    }
}

/** Recovery kit creation input is invalid (threshold/share bounds/custodians). */
export class DrRecoveryKitInvalid extends domainError(
    'DrRecoveryKitInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** Fewer usable recovery shares than the kit threshold were supplied. */
export class DrRecoveryThresholdNotMet extends domainError(
    'DrRecoveryThresholdNotMet',
    'validation'
)<{
    readonly kitId: string
    readonly threshold: number
    readonly provided: number
    readonly reason: string
}>() {
    override publicMessage() {
        return `dr_recovery_threshold_not_met: kit ${this.kitId} needs ${String(this.threshold)} shares, got ${String(this.provided)}. ${this.reason}`
    }
}

/** A recovery share is malformed, unseals to the wrong checksum, or conflicts. */
export class DrRecoveryShareInvalid extends domainError(
    'DrRecoveryShareInvalid',
    'validation'
)<{
    readonly kitId: string
    readonly shareIndex: number
    readonly reason: string
}>() {
    override publicMessage() {
        return `dr_recovery_share_invalid: share ${String(this.shareIndex)} of kit ${this.kitId}: ${this.reason}`
    }
}

/** The secret sealing dependency is unavailable; no plaintext share is stored. */
export class DrSecretSealUnavailable extends domainError(
    'DrSecretSealUnavailable',
    'dependency_missing'
)<{
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `dr_secret_seal_unavailable: ${this.reason} [dependency: ${this.dependency}; manual path: ${this.manualPath}]`
    }
}

/** Restore evidence/checksums did not match the manifest or attestation failed. */
export class DrRestoreAttestationInvalid extends domainError(
    'DrRestoreAttestationInvalid',
    'validation'
)<{
    readonly code: string
    readonly manifestId: string | null
    readonly restoreNodeId: string | null
    readonly reason: string
}>() {
    override publicMessage() {
        return `${this.code}: ${this.reason}`
    }
}

/** The fleet storage write/read failed; no partial state is reported as success. */
export class DrStorageFailure extends domainError(
    'DrStorageFailure',
    'bad_gateway'
)<{
    readonly operation: string
    readonly reason: string
}>() {
    override publicMessage() {
        return `DR storage ${this.operation} failed: ${this.reason}`
    }
}

export type DrReplicationDomainError =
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

export function isDrReplicationDomainError(
    error: unknown
): error is DrReplicationDomainError {
    return (
        error instanceof DrManifestSignatureInvalid ||
        error instanceof DrManifestNotFound ||
        error instanceof DrShardMissing ||
        error instanceof DrShardChecksumMismatch ||
        error instanceof DrPeerTransferRefused ||
        error instanceof DrShardPlacementRefused ||
        error instanceof DrRepairSourceUnavailable ||
        error instanceof DrRosterUnavailable ||
        error instanceof DrRecoveryKitUnavailable ||
        error instanceof DrRecoveryKitInvalid ||
        error instanceof DrRecoveryThresholdNotMet ||
        error instanceof DrRecoveryShareInvalid ||
        error instanceof DrSecretSealUnavailable ||
        error instanceof DrRestoreAttestationInvalid ||
        error instanceof DrStorageFailure
    )
}
