/**
 * Pure credential projection and rotation policy, shared by the Postgres
 * repository and the specs. A credential is never stored in plaintext: the
 * projection carries only the sha256 of the token plus its claims metadata.
 */
export type WorkloadCredentialStatus = 'active' | 'retiring' | 'revoked'

export type WorkloadCredentialProjection = {
    readonly credentialId: string
    readonly tokenHash: string
    readonly organizationId: string
    readonly projectId: string
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly nodeId: string
    readonly scopes: readonly string[]
    readonly status: WorkloadCredentialStatus
    readonly generation: number
    readonly issuedAt: number
    readonly expiresAt: number
    readonly rotatedFrom: string | null
    readonly overlapExpiresAt: number | null
    readonly revokedAt: number | null
}

/** Full projection for one node; never includes token plaintext. */
export type WorkloadCredentialSyncSnapshot = {
    readonly nodeId: string
    readonly syncedAt: number
    readonly credentials: readonly WorkloadCredentialProjection[]
}

export const MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS = 72 * 60 * 60 * 1_000

export function clampWorkloadCredentialOverlapMs(
    requestedMs: number = MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS
): number {
    if (!Number.isFinite(requestedMs) || requestedMs <= 0) return 0
    return Math.min(Math.floor(requestedMs), MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS)
}

export function nextWorkloadCredentialGeneration(
    credentials: readonly WorkloadCredentialProjection[]
): number {
    const highest = credentials.reduce(
        (max, credential) => Math.max(max, credential.generation),
        0
    )
    return highest + 1
}

/** A rotated-out credential is accepted until this instant (never past its own expiry). */
export function retirementOverlapExpiresAt(
    credential: Pick<WorkloadCredentialProjection, 'expiresAt'>,
    nowMs: number,
    overlapMs: number
): number {
    return Math.min(
        nowMs + clampWorkloadCredentialOverlapMs(overlapMs),
        credential.expiresAt
    )
}

/**
 * Rotation transition: every currently active credential for the workload
 * becomes `retiring` with an overlap window, leaving the new credential the
 * only active one.
 */
export function retireActiveWorkloadCredentials(
    credentials: readonly WorkloadCredentialProjection[],
    nowMs: number,
    overlapMs: number = MAX_WORKLOAD_CREDENTIAL_OVERLAP_MS
): readonly WorkloadCredentialProjection[] {
    const clamped = clampWorkloadCredentialOverlapMs(overlapMs)
    return credentials.map((credential) =>
        credential.status === 'active'
            ? {
                  ...credential,
                  status: 'retiring',
                  overlapExpiresAt: retirementOverlapExpiresAt(
                      credential,
                      nowMs,
                      clamped
                  ),
              }
            : credential
    )
}

export function revokeWorkloadCredential(
    credential: WorkloadCredentialProjection,
    nowMs: number
): WorkloadCredentialProjection {
    if (credential.status === 'revoked') return credential
    return {
        ...credential,
        status: 'revoked',
        revokedAt: nowMs,
    }
}

export function buildWorkloadCredentialSnapshot(
    credentials: readonly WorkloadCredentialProjection[],
    nodeId: string,
    syncedAt: number
): WorkloadCredentialSyncSnapshot {
    return {
        nodeId,
        syncedAt,
        credentials: credentials
            .filter((credential) => credential.nodeId === nodeId)
            .sort(
                (left, right) =>
                    left.issuedAt - right.issuedAt ||
                    left.credentialId.localeCompare(right.credentialId)
            ),
    }
}
