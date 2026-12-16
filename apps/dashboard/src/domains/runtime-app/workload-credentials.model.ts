import type {
    RuntimeAppWorkloadCredential,
    RuntimeAppWorkloadCredentialEvent,
    RuntimeAppWorkloadCredentialNodeSync,
    RuntimeAppWorkloadCredentialStatus,
} from '@deployer/bff-contracts/modules/runtime-app/workload-credentials'

/**
 * Pure view model for the operator workload credential panel.
 *
 * The contract never carries token plaintext; this model only shapes the
 * redacted fields, status badges, action gating and refusal copy.
 */
export type WorkloadCredentialViewState =
    RuntimeAppWorkloadCredentialStatus | 'expired' | 'overlap_expired'

export type WorkloadCredentialBadge = {
    readonly state: WorkloadCredentialViewState
    readonly label: string
    readonly tone: 'success' | 'warning' | 'danger' | 'neutral'
}

const BADGES: Readonly<
    Record<WorkloadCredentialViewState, WorkloadCredentialBadge>
> = {
    active: { state: 'active', label: 'Active', tone: 'success' },
    retiring: {
        state: 'retiring',
        label: 'Retiring (overlap)',
        tone: 'warning',
    },
    revoked: { state: 'revoked', label: 'Revoked', tone: 'danger' },
    expired: { state: 'expired', label: 'Expired', tone: 'neutral' },
    overlap_expired: {
        state: 'overlap_expired',
        label: 'Overlap expired',
        tone: 'neutral',
    },
}

export function credentialViewState(
    credential: Pick<
        RuntimeAppWorkloadCredential,
        'status' | 'expiresAt' | 'overlapExpiresAt'
    >,
    nowMs: number = Date.now()
): WorkloadCredentialViewState {
    if (credential.status === 'revoked') return 'revoked'
    if (Date.parse(credential.expiresAt) <= nowMs) return 'expired'
    if (
        credential.status === 'retiring' &&
        credential.overlapExpiresAt !== null &&
        Date.parse(credential.overlapExpiresAt) <= nowMs
    ) {
        return 'overlap_expired'
    }
    return credential.status
}

export function credentialBadge(
    credential: Pick<
        RuntimeAppWorkloadCredential,
        'status' | 'expiresAt' | 'overlapExpiresAt'
    >,
    nowMs: number = Date.now()
): WorkloadCredentialBadge {
    return BADGES[credentialViewState(credential, nowMs)]
}

export function targetNodeSummary(
    credential: Pick<RuntimeAppWorkloadCredential, 'targetNodeIds'>
): string {
    const count = credential.targetNodeIds.length
    return `${String(count)} node${count === 1 ? '' : 's'}: ${credential.targetNodeIds.join(', ')}`
}

export function tokenFingerprintLabel(
    credential: Pick<RuntimeAppWorkloadCredential, 'tokenHashPrefix'>
): string {
    return `sha256:${credential.tokenHashPrefix}… (fingerprint only)`
}

export type CredentialActionRefusal = {
    readonly allowed: boolean
    readonly reason: string | null
}

export function rotateAction(
    credential: Pick<RuntimeAppWorkloadCredential, 'status'>,
    busy = false
): CredentialActionRefusal {
    if (busy) {
        return {
            allowed: false,
            reason: 'Another credential action is running.',
        }
    }
    if (credential.status === 'revoked') {
        return {
            allowed: false,
            reason: 'A revoked credential cannot be rotated. Issue a new deployment credential instead.',
        }
    }
    return { allowed: true, reason: null }
}

export function revokeAction(
    credential: Pick<RuntimeAppWorkloadCredential, 'status'>,
    busy = false
): CredentialActionRefusal {
    if (busy) {
        return {
            allowed: false,
            reason: 'Another credential action is running.',
        }
    }
    if (credential.status === 'revoked') {
        return { allowed: false, reason: 'This credential is already revoked.' }
    }
    return { allowed: true, reason: null }
}

export function validateRotateReason(reason: string): string | null {
    const trimmed = reason.trim()
    if (trimmed.length > 500) {
        return 'Rotation reason must be 500 characters or fewer.'
    }
    return null
}

export function validateRevokeReason(reason: string): string | null {
    const trimmed = reason.trim()
    if (trimmed.length === 0) {
        return 'A revoke reason is required for the audit ledger.'
    }
    if (trimmed.length > 500) {
        return 'Revoke reason must be 500 characters or fewer.'
    }
    return null
}

export type WorkloadCredentialRowView = {
    readonly credentialId: string
    readonly shortId: string
    readonly workload: string
    readonly deploymentId: string
    readonly state: WorkloadCredentialViewState
    readonly statusLabel: string
    readonly statusTone: WorkloadCredentialBadge['tone']
    readonly generation: string
    readonly targets: string
    readonly fingerprint: string
    readonly issuedAt: string
    readonly expiresAt: string
    readonly overlapExpiresAt: string | null
    readonly renewalReason: string | null
    readonly revokedBy: string | null
    readonly revokeReason: string | null
}

const shortId = (id: string): string =>
    id.length > 12 ? `${id.slice(0, 8)}…` : id

export function credentialRowView(
    credential: RuntimeAppWorkloadCredential,
    nowMs: number = Date.now()
): WorkloadCredentialRowView {
    const badge = credentialBadge(credential, nowMs)
    return {
        credentialId: credential.credentialId,
        shortId: shortId(credential.credentialId),
        workload: credential.workloadId,
        deploymentId: credential.deploymentId,
        state: badge.state,
        statusLabel: badge.label,
        statusTone: badge.tone,
        generation: `g${String(credential.generation)}`,
        targets: targetNodeSummary(credential),
        fingerprint: tokenFingerprintLabel(credential),
        issuedAt: credential.issuedAt,
        expiresAt: credential.expiresAt,
        overlapExpiresAt: credential.overlapExpiresAt,
        renewalReason: credential.rotationReason,
        revokedBy: credential.revokedBy,
        revokeReason: credential.revokeReason,
    }
}

export function credentialExpiryCopy(
    credential: Pick<RuntimeAppWorkloadCredential, 'expiresAt'>,
    nowMs: number = Date.now()
): string {
    const remaining = Date.parse(credential.expiresAt) - nowMs
    if (remaining <= 0) return 'Expired'
    const hours = Math.floor(remaining / (60 * 60 * 1_000))
    if (hours < 24) return `Expires in ${String(hours)}h`
    return `Expires in ${String(Math.floor(hours / 24))}d`
}

const EVENT_LABELS: Readonly<
    Record<RuntimeAppWorkloadCredentialEvent['eventType'], string>
> = {
    issued: 'Issued',
    rotated: 'Rotated',
    renewed: 'Renewed',
    revoked: 'Revoked',
    synced: 'Synced',
    sync_failed: 'Sync failed',
}

export function eventSummary(event: RuntimeAppWorkloadCredentialEvent): string {
    const actor = event.actor === null ? 'system' : event.actor
    const reason =
        event.reason === null || event.reason.trim() === ''
            ? ''
            : ` — ${event.reason}`
    const node = event.nodeId === null ? '' : ` on ${event.nodeId}`
    return `${EVENT_LABELS[event.eventType]}${node} · g${String(event.generation)} · by ${actor}${reason}`
}

export function nodeSyncSummary(
    sync: RuntimeAppWorkloadCredentialNodeSync
): string {
    if (sync.status === 'synced') {
        return `${sync.nodeId}: synced (attempt ${String(sync.attempt)})`
    }
    if (sync.status === 'failed') {
        return `${sync.nodeId}: failed — ${sync.error ?? 'unknown error'}`
    }
    return `${sync.nodeId}: pending`
}

export type CredentialRefusalCopy = {
    readonly title: string
    readonly body: string
}

const ERROR_COPY: Readonly<Record<string, CredentialRefusalCopy>> = {
    UNAUTHORIZED: {
        title: 'Sign in required',
        body: 'Sign in as a platform administrator to manage workload credentials.',
    },
    FORBIDDEN: {
        title: 'Administrator role required',
        body: 'Only platform admins (superAdmin or admin) can list, rotate or revoke workload credentials.',
    },
    RuntimeAppWorkloadCredentialNotFoundError: {
        title: 'Credential not found in this organization',
        body: 'The credential does not exist in the active organization or was removed. Reload the list.',
    },
    RuntimeAppWorkloadCredentialInvalidError: {
        title: 'Action not allowed',
        body: 'That operation is not valid for the credential current state.',
    },
    RuntimeAppWorkloadCredentialUnavailableError: {
        title: 'Credential action unavailable',
        body: 'Required package/platform metadata is missing. Nothing was changed; check the runtime configuration.',
    },
    RuntimeAppWorkloadCredentialSyncError: {
        title: 'Node sync failed',
        body: 'The credential change was recorded but at least one node admin socket did not acknowledge the snapshot. Inspect the failed node sync row and retry.',
    },
}

const DEFAULT_REFUSAL: CredentialRefusalCopy = {
    title: 'Workload credential operation failed',
    body: 'The operation did not complete. Reload the credential and try again.',
}

export function credentialRefusalCopy(error: unknown): CredentialRefusalCopy {
    if (typeof error !== 'object' || error === null) return DEFAULT_REFUSAL
    const record = error as Record<string, unknown>
    for (const key of ['code', '_tag']) {
        const value = record[key]
        if (typeof value === 'string' && value in ERROR_COPY) {
            return ERROR_COPY[value] ?? DEFAULT_REFUSAL
        }
    }
    return DEFAULT_REFUSAL
}

export function auditSummary(
    credential: Pick<
        RuntimeAppWorkloadCredential,
        | 'status'
        | 'revokedBy'
        | 'revokeReason'
        | 'rotationReason'
        | 'auditRequestId'
    >
): string {
    if (credential.status === 'revoked') {
        const actor = credential.revokedBy ?? 'unknown'
        const reason = credential.revokeReason ?? 'no reason recorded'
        return `Revoked by ${actor}: ${reason}`
    }
    const reason = credential.rotationReason ?? 'initial issue'
    const request =
        credential.auditRequestId === null
            ? ''
            : ` · request ${credential.auditRequestId}`
    return `Renewal/rotation: ${reason}${request}`
}
