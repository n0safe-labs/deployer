import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'

import {
    DNS_SWITCH_DEPENDENCY,
    DNS_SWITCH_MANUAL_PATH,
    DNS_SWITCH_UNAVAILABLE_CODE,
} from '@deployer/fleet-contracts/modules/failover-execution/schemas'

import { NodeInventoryPort, SwarmClusterPort } from '../cluster/cluster.ports'

import type {
    FailoverFacts,
    FailoverFact,
    FailoverSwitchAvailability,
} from './failover-execution.rules'

/** The concrete failure shape a switch capability port rejects with. */
export class FailoverCapabilityRefusal extends Error {
    readonly code: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string

    constructor(input: {
        readonly code: string
        readonly dependency: string
        readonly reason: string
        readonly manualPath?: string
    }) {
        super(input.reason)
        this.name = 'FailoverCapabilityRefusal'
        this.code = input.code
        this.dependency = input.dependency
        this.reason = input.reason
        this.manualPath = input.manualPath ?? DNS_SWITCH_MANUAL_PATH
    }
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

export type FailoverSwitchInput = {
    readonly organizationId: string
    readonly executionId: string
    readonly fromRegion: string
    readonly toRegion: string
    readonly mode: 'live'
}

export type FailoverSwitchResult = {
    readonly detail: string
}

export type FailoverSwitchPortShape = {
    readonly availability: () => Effect.Effect<FailoverSwitchAvailability>
    readonly switchTraffic: (
        input: FailoverSwitchInput
    ) => Effect.Effect<FailoverSwitchResult, FailoverCapabilityRefusal>
    readonly verifyTraffic: (
        input: FailoverSwitchInput
    ) => Effect.Effect<FailoverSwitchResult, FailoverCapabilityRefusal>
    readonly rollbackTraffic: (
        input: FailoverSwitchInput
    ) => Effect.Effect<FailoverSwitchResult, FailoverCapabilityRefusal>
}

/**
 * Production live default: no real global DNS/entry switch exists in the fleet
 * tier, so availability refuses with `dns_switch_unavailable` and every attempt
 * to perform or roll back a traffic switch fails rather than pretending.
 */
class UnavailableGlobalSwitchPort implements FailoverSwitchPortShape {
    private refusal(): FailoverCapabilityRefusal {
        return new FailoverCapabilityRefusal({
            code: DNS_SWITCH_UNAVAILABLE_CODE,
            dependency: DNS_SWITCH_DEPENDENCY,
            reason: 'No real global DNS/entry traffic switch capability is configured for live failover; the platform cannot redirect traffic between regions.',
            manualPath: DNS_SWITCH_MANUAL_PATH,
        })
    }

    availability(): ReturnType<FailoverSwitchPortShape['availability']> {
        const refusal = this.refusal()
        return Effect.succeed({
            available: false,
            code: refusal.code,
            dependency: refusal.dependency,
            reason: refusal.reason,
            manualPath: refusal.manualPath,
        })
    }

    switchTraffic(
        _input: FailoverSwitchInput
    ): ReturnType<FailoverSwitchPortShape['switchTraffic']> {
        return Effect.fail(this.refusal())
    }

    verifyTraffic(
        _input: FailoverSwitchInput
    ): ReturnType<FailoverSwitchPortShape['verifyTraffic']> {
        return Effect.fail(this.refusal())
    }

    rollbackTraffic(
        _input: FailoverSwitchInput
    ): ReturnType<FailoverSwitchPortShape['rollbackTraffic']> {
        return Effect.fail(this.refusal())
    }
}

export class FailoverSwitchPort extends Context.Service<
    FailoverSwitchPort,
    FailoverSwitchPortShape
>()('fleet/FailoverSwitchPort') {
    static readonly live = UnavailableGlobalSwitchPort
}
