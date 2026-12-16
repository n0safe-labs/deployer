import {
    clampWorkloadCredentialOverlapMs,
    type WorkloadCredentialProjection,
    type WorkloadCredentialSyncSnapshot,
} from './workload-token.policy'

export type {
    WorkloadCredentialEventType,
    WorkloadCredentialNodeSyncStatus,
} from '@deployer/schema/global/runtime/workload-credential-lifecycle'
import type {
    WorkloadCredentialEventType,
    WorkloadCredentialNodeSyncStatus,
} from '@deployer/schema/global/runtime/workload-credential-lifecycle'

/** Persisted multi-node credential projection (hash + claims metadata only). */
export type WorkloadCredentialLifecycleProjection =
    WorkloadCredentialProjection & {
        readonly environmentId: string | null
        readonly targetNodeIds: readonly string[]
        readonly renewedAt: number | null
        readonly rotationReason: string | null
        readonly revokedBy: string | null
        readonly revokeReason: string | null
        readonly auditRequestId: string | null
    }

export type WorkloadCredentialEventDraft = {
    readonly credentialId: string
    readonly organizationId: string
    readonly projectId?: string | null
    readonly deploymentId?: string | null
    readonly serviceId?: string | null
    readonly nodeId?: string | null
    readonly eventType: WorkloadCredentialEventType
    readonly actor?: string | null
    readonly reason?: string | null
    readonly generation: number
    readonly metadata?: Record<string, unknown> | null
    readonly auditRequestId?: string | null
    readonly occurredAt: number
}

export type WorkloadCredentialNodeSyncDraft = {
    readonly credentialId: string
    readonly organizationId: string
    readonly nodeId: string
    readonly targetNodeId: string
    readonly status: WorkloadCredentialNodeSyncStatus
    readonly generation: number
    readonly syncedAt: number | null
    readonly error: string | null
    readonly nowMs: number
}

/** Sorted, unique, non-empty target node ids; never trusts wire ordering. */
export function normalizeTargetNodeIds(
    ids: readonly string[] | undefined | null
): readonly string[] {
    if (ids === undefined || ids === null) return []
    return [
        ...new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0)),
    ].sort()
}

/**
 * Project one credential for a specific target node. The node-local verifier
 * expects `credential.nodeId === localNodeId`; the Postgres row keeps the
 * primary `node_id` plus the full `targetNodeIds` set.
 */
export function projectCredentialForNode(
    credential: WorkloadCredentialLifecycleProjection,
    nodeId: string
): WorkloadCredentialProjection | null {
    if (!credential.targetNodeIds.includes(nodeId)) return null
    return {
        credentialId: credential.credentialId,
        tokenHash: credential.tokenHash,
        organizationId: credential.organizationId,
        projectId: credential.projectId,
        workloadId: credential.workloadId,
        serviceId: credential.serviceId,
        deploymentId: credential.deploymentId,
        environment: credential.environment,
        nodeId,
        scopes: [...credential.scopes],
        status: credential.status,
        generation: credential.generation,
        issuedAt: credential.issuedAt,
        expiresAt: credential.expiresAt,
        rotatedFrom: credential.rotatedFrom,
        overlapExpiresAt: credential.overlapExpiresAt,
        revokedAt: credential.revokedAt,
    }
}

/**
 * Build the node-local snapshot for one target: only credentials whose target
 * set includes `nodeId`, projected with that node as `nodeId`.
 */
export function buildNodeCredentialSnapshot(
    credentials: readonly WorkloadCredentialLifecycleProjection[],
    nodeId: string,
    syncedAt: number
): WorkloadCredentialSyncSnapshot {
    const projected = credentials
        .map((credential) => projectCredentialForNode(credential, nodeId))
        .filter(
            (credential): credential is WorkloadCredentialProjection =>
                credential !== null
        )
        .sort(
            (left, right) =>
                left.issuedAt - right.issuedAt ||
                left.credentialId.localeCompare(right.credentialId)
        )
    return { nodeId, syncedAt, credentials: projected }
}

export function buildNodeCredentialSnapshots(
    credentials: readonly WorkloadCredentialLifecycleProjection[],
    targetNodeIds: readonly string[],
    syncedAt: number
): readonly WorkloadCredentialSyncSnapshot[] {
    return normalizeTargetNodeIds(targetNodeIds).map((nodeId) =>
        buildNodeCredentialSnapshot(credentials, nodeId, syncedAt)
    )
}

export function nextLifecycleGeneration(
    credentials: readonly WorkloadCredentialLifecycleProjection[]
): number {
    return (
        credentials.reduce(
            (max, credential) => Math.max(max, credential.generation),
            0
        ) + 1
    )
}

/** Retire active rows with a bounded overlap window (<= 72h, <= own expiry). */
export function retireActiveCredentials(
    credentials: readonly WorkloadCredentialLifecycleProjection[],
    nowMs: number,
    overlapMs: number
): WorkloadCredentialLifecycleProjection[] {
    const clamped = clampWorkloadCredentialOverlapMs(overlapMs)
    return credentials.map((credential) =>
        credential.status === 'active'
            ? {
                  ...credential,
                  status: 'retiring',
                  overlapExpiresAt: Math.min(
                      nowMs + clamped,
                      credential.expiresAt
                  ),
              }
            : credential
    )
}

export function markCredentialRevoked(
    credential: WorkloadCredentialLifecycleProjection,
    input: {
        readonly nowMs: number
        readonly revokedBy?: string | null
        readonly reason?: string | null
        readonly auditRequestId?: string | null
    }
): WorkloadCredentialLifecycleProjection {
    if (credential.status === 'revoked') return credential
    return {
        ...credential,
        status: 'revoked',
        revokedAt: input.nowMs,
        revokedBy: input.revokedBy ?? credential.revokedBy,
        revokeReason: input.reason ?? credential.revokeReason,
        auditRequestId: input.auditRequestId ?? credential.auditRequestId,
    }
}

export function markCredentialRenewed(
    credential: WorkloadCredentialLifecycleProjection,
    input: {
        readonly nowMs: number
        readonly reason?: string | null
        readonly auditRequestId?: string | null
    }
): WorkloadCredentialLifecycleProjection {
    return {
        ...credential,
        renewedAt: input.nowMs,
        rotationReason: input.reason ?? credential.rotationReason,
        auditRequestId: input.auditRequestId ?? credential.auditRequestId,
    }
}
