import type { AgentAdmission } from '@deployer/node-agent-contracts'

/**
 * Admissions, as pure functions (C3, NET-075).
 *
 * Every member runs these against its own copy of the roster and its own clock, which is why a guest admission expires
 * without a controller: `expiresAt` is a signed field on the member, not a row somebody has to sweep.
 */

/** What an operator reaches when the issuer did not narrow it: the overlay, the private lane and the console. */
export const DEFAULT_OPERATOR_SCOPE = [
    'mesh',
    'lane:private',
    'console',
] as const

export type AdmissionFacts = Pick<AgentAdmission, 'kind' | 'expiresAt'> & {
    readonly scope: readonly string[]
}

/** A member with no admission record predates admissions and is a full node, so it never expires. */
export function admissionExpired(
    admission: AdmissionFacts | null | undefined,
    now: number
): boolean {
    if (admission === null || admission === undefined) return false
    return admission.expiresAt !== null && admission.expiresAt <= now
}

/** A member this agent still accepts: a full node, or an operator before its deadline. */
export function admissionActive(
    admission: AdmissionFacts | null | undefined,
    now: number
): boolean {
    return !admissionExpired(admission, now)
}

/**
 * Whether an admission may reach `resource` (`lane:private`, `console`, `port:5432`, …).
 *
 * A node is unscoped: it runs swarm work. An operator must hold the resource, and `mesh` means the overlay itself (the
 * dataplane policy that enforces the rest is NET-082).
 */
export function scopeAllows(
    admission: AdmissionFacts | null | undefined,
    resource: string
): boolean {
    if (admission === null || admission === undefined) return true
    if (admission.kind === 'node') return true
    return (
        admission.scope.includes('mesh') || admission.scope.includes(resource)
    )
}

/** Narrow what a caller asked for to a stable, de-duplicated list, so two issuers of the same grant agree. */
export function normalizeScope(scope: readonly string[]): readonly string[] {
    return [...new Set(scope)].sort()
}
