import type { CapabilitySet, Scope } from '@deployer/auth/authz'
import type { PermissionStore } from '@deployer/auth/permissions'

/**
 * A capability answer for a scope this process OWNS.
 *
 * The platform store answers `platform` from the `roles` table and knows nothing about a project's members, so a
 * project-scoped decision used to resolve to `[]` and enforce refused every project member. This port is where the
 * owning service supplies that answer from the rows it holds.
 *
 * `null` means "this source does not answer for that scope", which keeps the platform store as the fallback: a source
 * that has never heard of a scope must not silently become a denial.
 */
export type ScopeCapabilityQuery = {
    readonly actorId: string
    readonly scope: Scope
}

export interface ScopeCapabilitySource {
    readonly capabilities: (
        query: ScopeCapabilityQuery
    ) => Promise<CapabilitySet | null>
}

/**
 * Wrap a store with per-scope sources.
 *
 * `platform` goes straight to the base store — roles are its business. Every other scope asks each source in order and
 * takes the first non-`null` answer, UNIONED with the caller's platform capabilities: a platform `superAdmin` holds
 * every permission through `roles`, and the decision reads one scope at the gate (the lineage union only happens in
 * `evaluate`). Sources are pulled per call so an app installs its own at boot without rebuilding the policy.
 */
export function scopeCapabilityStore(
    base: PermissionStore,
    sources: () => readonly ScopeCapabilitySource[]
): PermissionStore {
    const snapshot = base.snapshot
    return {
        capabilities: async (actor, scope) => {
            const platform = await base.capabilities(actor, {
                kind: 'platform',
            })
            if (scope.kind === 'platform') return platform

            const query: ScopeCapabilityQuery = { actorId: actor.id, scope }
            for (const source of sources()) {
                const resolved = await source.capabilities(query)
                if (resolved === null) continue
                return {
                    permissions: [
                        ...new Set([
                            ...platform.permissions,
                            ...resolved.permissions,
                        ]),
                    ] as CapabilitySet['permissions'],
                    sources: [...platform.sources, ...resolved.sources],
                }
            }
            // No source claims the scope: a platform caller keeps its platform answer (superAdmin), everybody else has
            // nothing for it.
            return platform
        },
        // The port's snapshot is optional; forwarding it must stay optional too.
        // Capture the narrowed value: the closure loses the outer narrowing.
        ...(snapshot === undefined
            ? {}
            : {
                  snapshot: (() => {
                      const captured = snapshot
                      return () => captured()
                  })(),
              }),
    }
}
