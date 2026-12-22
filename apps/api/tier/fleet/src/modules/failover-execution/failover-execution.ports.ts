import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'

import { DNS_SWITCH_MANUAL_PATH } from '@deployer/fleet-contracts/modules/failover-execution/schemas'

import { NodeInventoryPort, SwarmClusterPort } from '../cluster/cluster.ports'

import { switchHealthRefusal } from './failover-execution.rules'

import { DnsFailoverTrafficTransport } from './failover-traffic.transport'

import {
    FailoverCapabilityRefusal,
    matchingTrafficRoutes,
    missingTrafficTransportRefusal,
    planTrafficRestore,
    planTrafficSwitch,
    refusalFromCapability,
    type FailoverTrafficAction,
    type FailoverTrafficCapability,
    type FailoverTrafficEndpoint,
    type FailoverTrafficEndpoints,
    type FailoverTrafficRoute,
    type FailoverTrafficTransportEnv,
    type FailoverTrafficTransportShape,
    type NewFailoverTrafficRoute,
} from './failover-execution.traffic'

import type {
    FailoverFacts,
    FailoverFact,
    FailoverSwitchAvailability,
} from './failover-execution.rules'

export { FailoverCapabilityRefusal }
export type {
    FailoverTrafficCapability,
    FailoverTrafficEndpoint,
    FailoverTrafficEndpoints,
    FailoverTrafficRoute,
    FailoverTrafficTransportEnv,
    FailoverTrafficTransportShape,
    NewFailoverTrafficRoute,
}

export type FailoverFactsInput = {
    readonly organizationId: string
    readonly environmentId: string | null
    readonly projectId: string | null
    readonly fromRegion: string
    readonly toRegion: string
}

export type FailoverFactsPortShape = {
    readonly readFacts: (
        input: FailoverFactsInput
    ) => Effect.Effect<FailoverFacts, never, DockerEngine>
}

const UNAVAILABLE = (
    source: string,
    dependency: string,
    reason: string
): FailoverFact<never> => ({
    available: false,
    source,
    dependency,
    reason,
})

/**
 * Live facts adapter: uses the persisted node inventory for target-region
 * readiness and the swarm snapshot for quorum/health. No real lease or
 * replication source is wired in fleet today, so those facts refuse by name
 * instead of inventing zero/healthy values.
 */
class LiveFailoverFactsPort implements FailoverFactsPortShape {
    readFacts(
        input: FailoverFactsInput
    ): ReturnType<FailoverFactsPortShape['readFacts']> {
        return Effect.gen(function* () {
            const inventory = yield* Effect.serviceOption(NodeInventoryPort)
            const inventoryUnavailable = UNAVAILABLE(
                'node-inventory',
                'primary-lease',
                'The persisted node inventory source is not wired to failover preflight.'
            )
            let targetRegion: FailoverFacts['targetRegion'] =
                inventoryUnavailable
            let sourcePrimary: FailoverFacts['sourcePrimary'] =
                inventoryUnavailable

            if (inventory._tag === 'None') {
                targetRegion = UNAVAILABLE(
                    'node-inventory',
                    'node-inventory',
                    'The persisted node inventory source is not wired to failover preflight.'
                )
                sourcePrimary = UNAVAILABLE(
                    'node-inventory',
                    'node-inventory',
                    'The persisted node inventory source is not wired to failover preflight.'
                )
            } else {
                yield* inventory.value.list().pipe(
                    Effect.match({
                        onFailure: (failure) => {
                            targetRegion = UNAVAILABLE(
                                'node-inventory',
                                'node-inventory',
                                typeof failure === 'object' &&
                                    'reason' in failure &&
                                    typeof failure.reason === 'string'
                                    ? failure.reason
                                    : 'The persisted node inventory could not be read.'
                            )
                            sourcePrimary = UNAVAILABLE(
                                'node-inventory',
                                'primary-lease',
                                'No control-plane lease or primary liveness source is wired; the node inventory also failed to read.'
                            )
                        },
                        onSuccess: (rows) => {
                            const inRegion = rows.filter(
                                (row) =>
                                    row.labels['deployer.region'] ===
                                    input.toRegion
                            )
                            const ready = inRegion.some(
                                (row) =>
                                    row.state === 'active' &&
                                    row.availability === 'active'
                            )
                            targetRegion = {
                                available: true,
                                source: 'node-inventory',
                                value: {
                                    region: input.toRegion,
                                    available: inRegion.length > 0,
                                    ready,
                                    detail:
                                        inRegion.length === 0
                                            ? `No node carries deployer.region '${input.toRegion}'.`
                                            : ready
                                              ? `Target region '${input.toRegion}' has ${String(inRegion.length)} node(s) with an active schedulable member.`
                                              : `Target region '${input.toRegion}' has ${String(inRegion.length)} node(s) but none are active and schedulable.`,
                                },
                            }
                            const sourceRows = rows.filter(
                                (row) =>
                                    row.labels['deployer.region'] ===
                                    input.fromRegion
                            )
                            sourcePrimary = UNAVAILABLE(
                                'node-inventory',
                                'primary-lease',
                                `No control-plane lease or primary liveness source is wired for region '${input.fromRegion}' (source region has ${String(sourceRows.length)} inventoried node(s)).`
                            )
                        },
                    })
                )
            }

            const swarm = yield* Effect.serviceOption(SwarmClusterPort)
            let quorum: FailoverFacts['quorum']
            if (swarm._tag === 'None') {
                quorum = UNAVAILABLE(
                    'swarm-cluster',
                    'swarm-quorum',
                    'The Swarm cluster snapshot port is not wired to failover preflight.'
                )
            } else {
                const snapshot = yield* swarm.value
                    .getLocalClusterSnapshot()
                    .pipe(
                        Effect.match({
                            onFailure: (failure) =>
                                UNAVAILABLE(
                                    'swarm-cluster',
                                    'swarm-quorum',
                                    typeof failure === 'object' &&
                                        'reason' in failure &&
                                        typeof failure.reason === 'string'
                                        ? failure.reason
                                        : 'The Swarm cluster snapshot could not be read.'
                                ),
                            onSuccess: (value) =>
                                ({
                                    available: true,
                                    source: 'swarm-cluster',
                                    value: {
                                        healthy:
                                            value.localNodeState === 'active' &&
                                            value.controlAvailable &&
                                            value.managerCount >= 1,
                                        managerCount: value.managerCount,
                                        detail: `Swarm localNodeState=${value.localNodeState}, controlAvailable=${String(value.controlAvailable)}, managerCount=${String(value.managerCount)}.`,
                                    },
                                }) satisfies FailoverFacts['quorum'],
                        })
                    )
                quorum = snapshot
            }

            const replication: FailoverFacts['replication'] = UNAVAILABLE(
                'replication',
                'replication-lag',
                'No region replication-lag or dependent-resource source is wired to fleet failover preflight.'
            )

            return {
                targetRegion,
                sourcePrimary,
                quorum,
                replication,
            } satisfies FailoverFacts
        })
    }
}

export class FailoverFactsPort extends Context.Service<
    FailoverFactsPort,
    FailoverFactsPortShape
>()('fleet/FailoverFactsPort') {
    static readonly live = LiveFailoverFactsPort
}

/**
 * Injectable traffic-routing transport: DNS records through the configured
 * providers in production (`FailoverTrafficTransport.live`), or a fake/edge
 * transport in tests. Its methods are the raw routing plane; planning,
 * idempotency, verification and restore live in `FailoverSwitchPort.live`.
 */
export class FailoverTrafficTransport extends Context.Service<
    FailoverTrafficTransport,
    FailoverTrafficTransportShape
>()('fleet/FailoverTrafficTransport') {
    static readonly live = DnsFailoverTrafficTransport
}

export type FailoverSwitchInput = {
    readonly organizationId: string
    readonly executionId: string
    readonly environmentId?: string | null | undefined
    readonly projectId?: string | null | undefined
    readonly fromRegion: string
    readonly toRegion: string
    readonly mode: 'live'
    /** Original routes persisted in the switch step output, when rolling back. */
    readonly restore?: readonly FailoverTrafficRoute[] | undefined
}

export type FailoverSwitchAvailabilityInput = {
    readonly organizationId: string
    readonly environmentId?: string | null | undefined
    readonly projectId?: string | null | undefined
    readonly fromRegion: string
    readonly toRegion: string
    readonly facts?: FailoverFacts | undefined
    readonly maxReplicationLagSeconds?: number | undefined
}

export type FailoverSwitchResult = {
    readonly detail: string
    readonly output?: Record<string, unknown> | undefined
}

export type FailoverSwitchPortShape = {
    readonly availability: (
        input?: FailoverSwitchAvailabilityInput
    ) => Effect.Effect<
        FailoverSwitchAvailability,
        never,
        FailoverTrafficTransportEnv
    >
    readonly switchTraffic: (
        input: FailoverSwitchInput
    ) => Effect.Effect<
        FailoverSwitchResult,
        FailoverCapabilityRefusal,
        FailoverTrafficTransportEnv
    >
    readonly verifyTraffic: (
        input: FailoverSwitchInput
    ) => Effect.Effect<
        FailoverSwitchResult,
        FailoverCapabilityRefusal,
        FailoverTrafficTransportEnv
    >
    readonly rollbackTraffic: (
        input: FailoverSwitchInput
    ) => Effect.Effect<
        FailoverSwitchResult,
        FailoverCapabilityRefusal,
        FailoverTrafficTransportEnv
    >
}

function unavailableOf(
    refusal: FailoverCapabilityRefusal
): FailoverSwitchAvailability {
    return {
        available: false,
        code: refusal.code,
        dependency: refusal.dependency,
        reason: refusal.reason,
        manualPath: refusal.manualPath,
    }
}

function requireTransport(): Effect.Effect<
    FailoverTrafficTransportShape,
    FailoverCapabilityRefusal
> {
    return Effect.gen(function* () {
        const option = yield* Effect.serviceOption(FailoverTrafficTransport)
        if (option._tag === 'None') {
            return yield* Effect.fail(missingTrafficTransportRefusal())
        }
        return option.value
    })
}

function applyTrafficActions(
    transport: FailoverTrafficTransportShape,
    actions: readonly FailoverTrafficAction[]
): Effect.Effect<void, FailoverCapabilityRefusal, FailoverTrafficTransportEnv> {
    return Effect.gen(function* () {
        for (const action of actions) {
            switch (action.type) {
                case 'create':
                    yield* transport.createRoute(action.route)
                    break
                case 'update':
                    yield* transport.updateRoute(action.route, {
                        weight: action.weight,
                    })
                    break
                case 'delete':
                    yield* transport.deleteRoute(action.route)
                    break
            }
        }
    })
}

function endpointInputOf(input: {
    readonly organizationId: string
    readonly environmentId?: string | null | undefined
    readonly projectId?: string | null | undefined
    readonly fromRegion: string
    readonly toRegion: string
    readonly executionId?: string | undefined
}): {
    readonly organizationId: string
    readonly environmentId?: string | null | undefined
    readonly projectId?: string | null | undefined
    readonly fromRegion: string
    readonly toRegion: string
    readonly executionId?: string | undefined
} {
    return {
        organizationId: input.organizationId,
        environmentId: input.environmentId,
        projectId: input.projectId,
        fromRegion: input.fromRegion,
        toRegion: input.toRegion,
        executionId: input.executionId,
    }
}

/**
 * Live traffic switch adapter over the injectable `FailoverTrafficTransport`.
 *
 * - `availability` checks transport readiness, the facts health gate (when
 *   the service passes the preflight facts) and that both region endpoints
 *   resolve. A missing transport still refuses with `dns_switch_unavailable`
 *   / `global-dns-switch` and the manual runbook path.
 * - `switchTraffic` converges the transport routes to the target region,
 *   idempotently (a replay with traffic already on target is a no-op success).
 * - `verifyTraffic` reads the routes back and refuses when target routing is
 *   absent (or source routes remain in flip mode) — it never assumes success.
 * - `rollbackTraffic` restores the persisted original routes (or the source
 *   endpoints symmetrically when no snapshot is available) and is idempotent.
 */
class GlobalTrafficSwitchPort implements FailoverSwitchPortShape {
    availability(
        input?: FailoverSwitchAvailabilityInput
    ): ReturnType<FailoverSwitchPortShape['availability']> {
        return Effect.gen(function* () {
            const option = yield* Effect.serviceOption(FailoverTrafficTransport)
            if (option._tag === 'None') {
                return unavailableOf(missingTrafficTransportRefusal())
            }
            const transport = option.value
            const capability = yield* transport.capability()
            if (!capability.available) {
                return unavailableOf(refusalFromCapability(capability))
            }
            if (input?.facts !== undefined) {
                const health = switchHealthRefusal(
                    input.facts,
                    input.fromRegion,
                    input.toRegion,
                    input.maxReplicationLagSeconds
                )
                if (health !== null) {
                    return unavailableOf(new FailoverCapabilityRefusal(health))
                }
            }
            if (input !== undefined) {
                const probe = yield* Effect.result(
                    transport.endpoints(endpointInputOf(input))
                )
                if (probe._tag === 'Failure') {
                    return unavailableOf(probe.failure)
                }
            }
            return {
                available: true,
                dependency: capability.dependency,
                detail: capability.detail,
            } satisfies FailoverSwitchAvailability
        })
    }

    switchTraffic(
        input: FailoverSwitchInput
    ): ReturnType<FailoverSwitchPortShape['switchTraffic']> {
        return Effect.gen(function* () {
            const transport = yield* requireTransport()
            const capability = yield* transport.capability()
            if (!capability.available) {
                return yield* Effect.fail(refusalFromCapability(capability))
            }
            const endpoints = yield* transport.endpoints(endpointInputOf(input))
            const routes = yield* transport.listRoutes()
            const planned = planTrafficSwitch({
                executionId: input.executionId,
                mode: capability.mode,
                targetWeight: capability.targetWeight,
                fromRegion: input.fromRegion,
                toRegion: input.toRegion,
                endpoints,
                routes,
            })
            if (!planned.ok) {
                return yield* Effect.fail(
                    new FailoverCapabilityRefusal(planned.refusal)
                )
            }
            yield* applyTrafficActions(transport, planned.plan.actions)
            const detail = planned.plan.already
                ? `Traffic already resolves to target region '${input.toRegion}' (${capability.mode} mode, no changes needed).`
                : `Switched traffic from '${input.fromRegion}' to '${input.toRegion}' (${capability.mode} mode, ${String(planned.plan.actions.length)} change(s)) via ${capability.dependency}.`
            return {
                detail,
                output: {
                    traffic: {
                        executionId: input.executionId,
                        dependency: capability.dependency,
                        mode: capability.mode,
                        fromRegion: input.fromRegion,
                        toRegion: input.toRegion,
                        already: planned.plan.already,
                        changes: planned.plan.actions.length,
                        previous: planned.plan.previous,
                    },
                },
            } satisfies FailoverSwitchResult
        })
    }

    verifyTraffic(
        input: FailoverSwitchInput
    ): ReturnType<FailoverSwitchPortShape['verifyTraffic']> {
        return Effect.gen(function* () {
            const transport = yield* requireTransport()
            const capability = yield* transport.capability()
            if (!capability.available) {
                return yield* Effect.fail(refusalFromCapability(capability))
            }
            const endpoints = yield* transport.endpoints(endpointInputOf(input))
            const routes = yield* transport.listRoutes()
            const targetMatches = matchingTrafficRoutes(routes, endpoints.to)
            const sourceMatches = matchingTrafficRoutes(routes, endpoints.from)
            const failed = (
                reason: string
            ): Effect.Effect<never, FailoverCapabilityRefusal> =>
                Effect.fail(
                    new FailoverCapabilityRefusal({
                        code: 'verify_traffic_failed',
                        dependency: capability.dependency,
                        reason,
                        manualPath: DNS_SWITCH_MANUAL_PATH,
                    })
                )
            if (targetMatches.length === 0) {
                return yield* failed(
                    `Traffic does not resolve to target region '${input.toRegion}' after the switch (dependency: ${capability.dependency}).`
                )
            }
            if (capability.mode === 'flip' && sourceMatches.length > 0) {
                return yield* failed(
                    `Source region '${input.fromRegion}' routes are still present after the flip; traffic has not fully moved to '${input.toRegion}'.`
                )
            }
            if (
                capability.mode === 'weighted' &&
                targetMatches.every(
                    (route) => route.weight !== null && route.weight <= 0
                )
            ) {
                return yield* failed(
                    `Target region '${input.toRegion}' routes carry no traffic weight after the weighted switch.`
                )
            }
            return {
                detail: `Traffic verified for target region '${input.toRegion}': ${String(targetMatches.length)} route(s) resolve to target and ${String(sourceMatches.length)} source route(s) remain (${capability.mode} mode, dependency ${capability.dependency}).`,
                output: {
                    trafficVerify: {
                        executionId: input.executionId,
                        dependency: capability.dependency,
                        mode: capability.mode,
                        targetRoutes: targetMatches.length,
                        sourceRoutes: sourceMatches.length,
                        verified: true,
                    },
                },
            } satisfies FailoverSwitchResult
        })
    }

    rollbackTraffic(
        input: FailoverSwitchInput
    ): ReturnType<FailoverSwitchPortShape['rollbackTraffic']> {
        return Effect.gen(function* () {
            const transport = yield* requireTransport()
            const capability = yield* transport.capability()
            if (!capability.available) {
                return yield* Effect.fail(refusalFromCapability(capability))
            }
            const endpoints = yield* transport.endpoints(endpointInputOf(input))
            const routes = yield* transport.listRoutes()
            const snapshot =
                input.restore !== undefined && input.restore.length > 0
                    ? input.restore
                    : undefined
            const planned = planTrafficRestore({
                fromRegion: input.fromRegion,
                toRegion: input.toRegion,
                mode: capability.mode,
                endpoints,
                routes,
                snapshot,
            })
            if (!planned.ok) {
                return yield* Effect.fail(
                    new FailoverCapabilityRefusal(planned.refusal)
                )
            }
            yield* applyTrafficActions(transport, planned.plan.actions)
            const detail = planned.plan.already
                ? `Traffic already resolves to source region '${input.fromRegion}'; nothing to relinquish.`
                : `Restored traffic to source region '${input.fromRegion}' from '${input.toRegion}' (${String(planned.plan.actions.length)} change(s), ${capability.mode} mode) via ${capability.dependency}.`
            return {
                detail,
                output: {
                    trafficRollback: {
                        executionId: input.executionId,
                        dependency: capability.dependency,
                        mode: capability.mode,
                        fromRegion: input.fromRegion,
                        toRegion: input.toRegion,
                        already: planned.plan.already,
                        changes: planned.plan.actions.length,
                        restored: true,
                    },
                },
            } satisfies FailoverSwitchResult
        })
    }
}

export class FailoverSwitchPort extends Context.Service<
    FailoverSwitchPort,
    FailoverSwitchPortShape
>()('fleet/FailoverSwitchPort') {
    static readonly live = GlobalTrafficSwitchPort
}
