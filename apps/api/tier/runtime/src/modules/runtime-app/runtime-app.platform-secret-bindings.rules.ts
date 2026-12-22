import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { RuntimePlatformSecretBinding } from '@deployer/runtime-app-contracts/modules/platform-secret-bindings/index'
import type { RuntimeAppSecretGrantRow } from '@deployer/schema/global/runtime/runtime-app-secrets'

import type { RuntimePlatformSecretBindingSummaryRecord } from './runtime-app.platform-secret-bindings.repository'

export type RuntimePlatformSecretBindingCursor = {
    readonly createdAt: Date
    readonly id: string
}

export type RuntimePlatformSecretBindingScopeClaims = Pick<
    WorkloadAssertionClaims,
    | 'organizationId'
    | 'projectId'
    | 'environmentId'
    | 'serviceId'
    | 'deploymentId'
    | 'sub'
>

/** Canonical public ref exposed by the binding resolver. */
export function publicPlatformSecretBindingRef(key: string): string {
    return `platform-secret:${key}`
}

/**
 * Accept `platform-secret:<key>`, `platform://<key>` or a bare key as a
 * resolve lookup ref. Returns null when the string is not a valid key ref.
 */
export function bindingLookupKey(ref: string): string | null {
    const trimmed = ref.trim()
    if (trimmed.length === 0) return null
    for (const prefix of ['platform-secret:', 'platform://']) {
        if (!trimmed.startsWith(prefix)) continue
        const key = trimmed.slice(prefix.length)
        if (key.length === 0 || /\s/.test(key)) return null
        return key
    }
    if (/[\s:]/.test(trimmed)) return null
    return trimmed
}

export function effectivePlatformSecretBindingStatus(
    row: Pick<
        RuntimePlatformSecretBindingSummaryRecord,
        'status' | 'expiresAt'
    >,
    now: Date
): RuntimePlatformSecretBinding['status'] {
    if (row.status === 'active' && row.expiresAt !== null) {
        if (row.expiresAt.getTime() <= now.getTime()) return 'expired'
    }
    return row.status
}

export function toPlatformSecretBindingView(
    row: RuntimePlatformSecretBindingSummaryRecord,
    now: Date
): RuntimePlatformSecretBinding {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        grantId: row.grantId,
        platformSecretId: row.platformSecretId,
        platformSecretKey: row.platformSecretKey,
        versionMode: row.versionMode,
        pinnedVersion: row.pinnedVersion,
        status: effectivePlatformSecretBindingStatus(row, now),
        expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString(),
        rotatedAt: row.rotatedAt === null ? null : row.rotatedAt.toISOString(),
        revision: row.revision,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export function encodeBindingCursor(
    cursor: RuntimePlatformSecretBindingCursor
): string {
    return Buffer.from(
        JSON.stringify({
            createdAt: cursor.createdAt.toISOString(),
            id: cursor.id,
        }),
        'utf8'
    ).toString('base64url')
}

export function decodeBindingCursor(
    raw: string
): RuntimePlatformSecretBindingCursor | null {
    try {
        const parsed: unknown = JSON.parse(
            Buffer.from(raw, 'base64url').toString('utf8')
        )
        if (parsed === null || typeof parsed !== 'object') return null
        const record = parsed as Record<string, unknown>
        if (typeof record.id !== 'string' || record.id.length === 0) {
            return null
        }
        if (typeof record.createdAt !== 'string') return null
        const createdAt = new Date(record.createdAt)
        if (Number.isNaN(createdAt.getTime())) return null
        return { createdAt, id: record.id }
    } catch {
        return null
    }
}

export function bindingMatchesClaims(
    binding: Pick<
        RuntimePlatformSecretBindingSummaryRecord,
        | 'organizationId'
        | 'projectId'
        | 'environmentId'
        | 'serviceId'
        | 'deploymentId'
        | 'workloadId'
    >,
    claims: RuntimePlatformSecretBindingScopeClaims
): boolean {
    if (binding.organizationId !== claims.organizationId) return false
    if (binding.projectId !== null && binding.projectId !== claims.projectId) {
        return false
    }
    if (
        binding.environmentId !== null &&
        binding.environmentId !== claims.environmentId
    ) {
        return false
    }
    if (binding.serviceId !== claims.serviceId) return false
    if (
        binding.deploymentId !== null &&
        binding.deploymentId !== claims.deploymentId
    ) {
        return false
    }
    if (binding.workloadId !== null && binding.workloadId !== claims.sub) {
        return false
    }
    return true
}

export function grantMatchesClaims(
    grant: Pick<
        RuntimeAppSecretGrantRow,
        | 'organizationId'
        | 'projectId'
        | 'environmentId'
        | 'serviceId'
        | 'deploymentId'
    >,
    claims: Pick<
        WorkloadAssertionClaims,
        | 'organizationId'
        | 'projectId'
        | 'environmentId'
        | 'serviceId'
        | 'deploymentId'
    >
): boolean {
    if (grant.organizationId !== claims.organizationId) return false
    if (grant.projectId !== null && grant.projectId !== claims.projectId) {
        return false
    }
    if (
        grant.environmentId !== null &&
        grant.environmentId !== claims.environmentId
    ) {
        return false
    }
    if (grant.serviceId !== null && grant.serviceId !== claims.serviceId) {
        return false
    }
    if (
        grant.deploymentId !== null &&
        grant.deploymentId !== claims.deploymentId
    ) {
        return false
    }
    return true
}

export function isPlatformSecretKind(
    kind: string
): kind is 'string' | 'secret' | 'file' {
    return kind === 'string' || kind === 'secret' || kind === 'file'
}
