import type { Effect } from 'effect'

import type { CapabilitySet, Scope } from '@deployer/auth/authz'

/** The actor and scope a source answers a capability question for. */
export type ScopeCapabilityQuery = {
    readonly actorId: string
    readonly scope: Scope
}

/**
 * Effect-native capability source for a scope this process OWNS.
 *
 * `null` means "this source does not answer for that scope", which keeps the platform store as the fallback: a source
 * that has never heard of a scope must not silently become a denial. `access-policy` unions these sources directly in
 * the caller's Effect; the port is Effect-native end-to-end.
 */
export interface EffectScopeCapabilitySource {
    readonly capabilities: (
        query: ScopeCapabilityQuery
    ) => Effect.Effect<CapabilitySet | null, unknown>
}
