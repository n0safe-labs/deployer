import { Effect } from 'effect'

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
    ) => Effect.Effect<CapabilitySet | null, unknown>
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
        capabilities: (actor, scope) =>
            Effect.gen(function* () {
                const platform = yield* base.capabilities(actor, {
                    kind: 'platform',
                })
                if (scope.kind === 'platform') return platform

                // The base store may still contribute at a resource scope: the role snapshot answers
                // the caller's custom assignments there (`FEAT-112`). Union it with the owning
                // service's answer instead of replacing one with the other.
                const scopedBase = yield* base.capabilities(actor, scope)
                const query: ScopeCapabilityQuery = {
                    actorId: actor.id,
                    scope,
                }
                const resolved: CapabilitySet[] = []
                for (const source of sources()) {
                    const answer = yield* source.capabilities(query)
                    if (answer !== null) resolved.push(answer)
                }
                return {
                    permissions: [
                        ...new Set([
                            ...platform.permissions,
                            ...scopedBase.permissions,
                            ...resolved.flatMap((answer) => answer.permissions),
                        ]),
                    ] as CapabilitySet['permissions'],
                    sources: [
                        ...platform.sources,
                        ...scopedBase.sources,
                        ...resolved.flatMap((answer) => answer.sources),
                    ],
                }
            }),
        // The port's snapshot is optional; forwarding it must stay optional too.
        // Capture the narrowed value: the closure loses the outer narrowing.
        ...(snapshot === undefined
            ? {}
            : {
                  snapshot: (() => {
                      const captured = snapshot
                      return () => captured.call(base)
                  })(),
              }),
    }
}
