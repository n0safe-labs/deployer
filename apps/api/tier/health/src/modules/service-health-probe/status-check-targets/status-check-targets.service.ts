import { Context, Effect } from 'effect'

import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
    runtimeInternalReadsContract,
} from '@deployer/shared/core/modules/peer-reads/index'

import {
    buildProbeTarget,
    ROUTES_UNAVAILABLE_REASON,
    type StatusCheckTarget,
} from './status-check-targets.model'

/** What the target resolver can answer, including the honest "could not read" case. */
export type StatusCheckTargetResolution = {
    readonly targets: Map<string, StatusCheckTarget>
    readonly unavailable: boolean
    readonly reason: string | null
}

export type StatusCheckTargetsShape = {
    /**
     * Resolve published targets for the given services (all when omitted).
     *
     * Never fails: an unreadable peer is `unavailable` with a reason, which the
     * screen renders as "not checked" instead of an empty healthy list.
     */
    readonly resolve: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<StatusCheckTargetResolution, never>
}

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/**
 * The published custom-domain mappings → the services they reach.
 *
 * ── WHY THE PEER READS ARE CONSUMED ───────────────────────────────────────
 * Project owns verified domain mappings and runtime owns which services have a
 * successful container. The checker asks each owner for those facts instead of
 * joining their tables itself, then applies the same public-host rules the
 * ingress uses: only public mappings with a live container become targets.
 */
export class StatusCheckTargets extends Context.Service<
    StatusCheckTargets,
    StatusCheckTargetsShape
>()('health/StatusCheckTargets') {
    static readonly live = class StatusCheckTargetsImpl implements StatusCheckTargetsShape {
        constructor(private readonly peer?: PeerReads) {}

        resolve(
            serviceIds?: readonly string[]
        ): ReturnType<StatusCheckTargetsShape['resolve']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const [{ mappings }, { rows }] = yield* Effect.all(
                    [
                        peer.call(
                            'project',
                            projectInternalReadsContract,
                            (client) => client.verifiedDomainMappings({})
                        ),
                        peer.call(
                            'runtime',
                            runtimeInternalReadsContract,
                            (client) => client.containerServiceMap({})
                        ),
                    ],
                    { concurrency: 'unbounded' }
                )

                const deployedServices = new Set(
                    rows.map((row) => row.serviceId)
                )
                const targets = new Map<string, StatusCheckTarget>()
                for (const mapping of mappings) {
                    if (mapping.serviceVisibility !== 'public') continue
                    if (!deployedServices.has(mapping.serviceId)) continue
                    if (targets.has(mapping.serviceId)) continue
                    const target = buildProbeTarget(
                        mapping.host,
                        mapping.normalizedBasePath
                    )
                    if (target === null) continue
                    targets.set(mapping.serviceId, {
                        serviceId: mapping.serviceId,
                        ...target,
                    })
                }

                if (serviceIds === undefined) {
                    return { targets, unavailable: false, reason: null }
                }
                const wanted = new Set(serviceIds)
                const filtered = new Map<string, StatusCheckTarget>()
                for (const [serviceId, target] of targets) {
                    if (wanted.has(serviceId)) filtered.set(serviceId, target)
                }
                return { targets: filtered, unavailable: false, reason: null }
            }).pipe(
                Effect.catch((error) =>
                    Effect.gen(function* () {
                        yield* Effect.logWarning(
                            `Status check targets could not be resolved: ${describe(error)}`
                        )
                        return {
                            targets: new Map<string, StatusCheckTarget>(),
                            unavailable: true,
                            reason: ROUTES_UNAVAILABLE_REASON,
                        }
                    })
                )
            )
        }
    }
}
