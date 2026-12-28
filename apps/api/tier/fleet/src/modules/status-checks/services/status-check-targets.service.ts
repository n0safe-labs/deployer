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
} from '../status-check-targets.model'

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
     * Never fails: an unreadable route source is `unavailable` with a reason, which the
     * screen renders as "not checked" instead of an empty healthy list.
     */
    readonly resolve: (
        serviceIds?: readonly string[]
    ) => Effect.Effect<StatusCheckTargetResolution>
}

const EMPTY: StatusCheckTargetResolution = {
    targets: new Map(),
    unavailable: false,
    reason: null,
}

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/**
 * The published routes → the services they reach.
 *
 * A target is a verified public domain mapping whose service currently has a
 * live container. Project owns the mappings and runtime owns the container map;
 * both are read through their peer contracts instead of opening those tables.
 */
export class StatusCheckTargets extends Context.Service<
    StatusCheckTargets,
    StatusCheckTargetsShape
>()('fleet/StatusCheckTargets') {
    static readonly live = class StatusCheckTargetsImpl implements StatusCheckTargetsShape {
        constructor(private readonly peer?: PeerReads) {}

        resolve(
            serviceIds?: readonly string[]
        ): ReturnType<StatusCheckTargetsShape['resolve']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { mappings } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.verifiedDomainMappings({})
                )
                const { rows: containers } = yield* peer.call(
                    'runtime',
                    runtimeInternalReadsContract,
                    (client) => client.containerServiceMap({})
                )
                if (mappings.length === 0 || containers.length === 0) {
                    return EMPTY
                }

                const liveServices = new Set(
                    containers.map((row) => row.serviceId)
                )
                const targets = new Map<string, StatusCheckTarget>()
                for (const mapping of mappings) {
                    if (mapping.serviceVisibility !== 'public') continue
                    if (!liveServices.has(mapping.serviceId)) continue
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
