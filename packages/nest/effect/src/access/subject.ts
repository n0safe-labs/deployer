import { Context, type Effect } from 'effect'

import type { CapabilitySet } from '@deployer/auth/authz'

/**
 * The capabilities of a SUBJECT (a platform user) other than the caller: what `.notAbove()` compares with.
 *
 * Platform resources name a subject, not a scope, so their effective permissions are identity's fact and not derivable
 * from the request. Identity provides the `live` Layer (its own tables); a service that needs the subset rule provides
 * this tag too. Same plugin model as `ScopeResolver` (design §4), one axis over.
 */
export type SubjectCapabilitiesShape = {
    readonly capabilities: (
        actorId: string
    ) => Effect.Effect<CapabilitySet, never, never>
}

export class SubjectCapabilities extends Context.Service<
    SubjectCapabilities,
    SubjectCapabilitiesShape
>()('access/SubjectCapabilities') {}

/** A proper subset: every target permission is the caller's, and the caller holds at least one more. */
export function isStrictSubset(
    target: readonly string[],
    caller: readonly string[]
): boolean {
    const held = new Set(caller)
    const own = new Set(target)
    if (own.size === 0) return true
    for (const permission of own) if (!held.has(permission)) return false
    return own.size < held.size
}
