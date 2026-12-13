import type { WorkloadIdentity } from '@deployer/bff-contracts/modules/workload-identity'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * Workload identities, as pure derivations over the BFF contract.
 *
 * The row type is the contract's own (`workloadIdentitySchema`): an identity
 * carries no secret of its own — the workload proves itself to the issuer
 * and exchanges its token; the row only caps what that exchange may grant.
 */

export type { WorkloadIdentity }

/**
 * The roles the sheet offers. The contract takes a free role string (the
 * server refuses anything above the granting actor), so this list is the
 * dashboard's suggestion set, not an authority: the adaptation point is
 * this constant if the server ever publishes a grantable list.
 */
export const WORKLOAD_GRANTABLE_ROLES = [
    'viewer',
    'operator',
    'deployer',
    'admin',
] as const

export function identityMark(identity: Pick<WorkloadIdentity, 'status'>): {
    word: string
    tone: Tone
} {
    switch (identity.status) {
        case 'active':
            return { word: 'Active', tone: 'live' }
        case 'disabled':
            return { word: 'Disabled', tone: 'idle' }
        case 'revoked':
            return { word: 'Revoked', tone: 'fault' }
    }
}

/** "Whole platform" / project / environment, as one table label. */
export function identityScopeLabel(
    identity: Pick<WorkloadIdentity, 'projectId' | 'environmentId'>
): string {
    if (identity.projectId === null) return 'Whole platform'
    const project = `project ${identity.projectId.slice(0, 8)}`
    if (identity.environmentId === null) return project
    return `env ${identity.environmentId.slice(0, 8)} · ${project}`
}

/** "deploy, logs, status" -> the allowed-scope list a save sends. */
export function scopeList(text: string): string[] {
    const seen = new Set<string>()
    for (const part of text.split(/[,\n]/)) {
        const value = part.trim()
        if (value !== '') seen.add(value)
    }
    return [...seen]
}

export function scopesText(scopes: readonly string[]): string {
    return scopes.join(', ')
}

/** Seconds a capped exchange may live, as a short table label. */
export function ttlLabel(maxTtlSeconds: number): string {
    if (maxTtlSeconds <= 0) return 'No exchange'
    if (maxTtlSeconds < 3600) return `${String(maxTtlSeconds)}s`
    if (maxTtlSeconds < 86_400) {
        return `${String(Math.round(maxTtlSeconds / 3600))}h`
    }
    return `${String(Math.round(maxTtlSeconds / 86_400))}d`
}
