import { Context, Effect } from 'effect'

import {
    SAFE_FAULT_RUNBOOK_PATH,
    type SafeFaultDrillPlanItem,
} from '@deployer/fleet-contracts/modules/game-day-drills/schemas'

import { SafeFaultPortUnavailableError } from './game-day-drills.errors'

import type {
    SafeFaultAbortAvailabilityFact,
    SafeFaultBackupFreshnessFact,
    SafeFaultBlastRadiusFact,
    SafeFaultClusterNodesFact,
} from './game-day-drills.rules'

export type SafeFaultTarget = Record<string, unknown>

function livePortUnavailable(
    dependency: string,
    capability: string
): Effect.Effect<never, SafeFaultPortUnavailableError> {
    return Effect.fail(
        new SafeFaultPortUnavailableError({
            dependency,
            manualPath: SAFE_FAULT_RUNBOOK_PATH,
            reason: `No live ${capability} capability is wired to safe-fault game day drills.`,
        })
    )
}

export type FaultReplicaPortShape = {
    readonly stopReplica: (
        target: SafeFaultTarget
    ) => Effect.Effect<void, SafeFaultPortUnavailableError>
    readonly restoreReplica: (
        target: SafeFaultTarget
    ) => Effect.Effect<void, SafeFaultPortUnavailableError>
}

/**
 * Reversible Swarm service replica stop/restore. The live implementation
 * refuses by name until a real capability is wired; tests inject a fake.
 */
export class FaultReplicaPort extends Context.Service<
    FaultReplicaPort,
    FaultReplicaPortShape
>()('fleet/FaultReplicaPort') {
    static readonly live = class LiveFaultReplicaPort implements FaultReplicaPortShape {
        stopReplica(
            _target: SafeFaultTarget
        ): ReturnType<FaultReplicaPortShape['stopReplica']> {
            return livePortUnavailable(
                'swarm-service-control',
                'Swarm replica stop/restore'
            )
        }

        restoreReplica(
            _target: SafeFaultTarget
        ): ReturnType<FaultReplicaPortShape['restoreReplica']> {
            return livePortUnavailable(
                'swarm-service-control',
                'Swarm replica stop/restore'
            )
        }
    }
}

export type FaultPgTaskPortShape = {
    readonly killPgTask: (
        target: SafeFaultTarget
    ) => Effect.Effect<void, SafeFaultPortUnavailableError>
    readonly verifyPgTaskRecovered: (
        target: SafeFaultTarget
    ) => Effect.Effect<void, SafeFaultPortUnavailableError>
}

/**
 * Reversible Postgres backend task termination + recovery verification. The
 * live implementation refuses by name until a real capability is wired.
 */
export class FaultPgTaskPort extends Context.Service<
    FaultPgTaskPort,
    FaultPgTaskPortShape
>()('fleet/FaultPgTaskPort') {
    static readonly live = class LiveFaultPgTaskPort implements FaultPgTaskPortShape {
        killPgTask(
            _target: SafeFaultTarget
        ): ReturnType<FaultPgTaskPortShape['killPgTask']> {
            return livePortUnavailable(
                'postgres-control',
                'Postgres backend task kill/verify'
            )
        }

        verifyPgTaskRecovered(
            _target: SafeFaultTarget
        ): ReturnType<FaultPgTaskPortShape['verifyPgTaskRecovered']> {
            return livePortUnavailable(
                'postgres-control',
                'Postgres backend task kill/verify'
            )
        }
    }
}

export type FaultWireguardPortShape = {
    readonly dropPeer: (
        target: SafeFaultTarget
    ) => Effect.Effect<void, SafeFaultPortUnavailableError>
    readonly restorePeer: (
        target: SafeFaultTarget
    ) => Effect.Effect<void, SafeFaultPortUnavailableError>
}

/**
 * Reversible WireGuard peer drop/restore. The live implementation refuses by
 * name until a real capability is wired.
 */
export class FaultWireguardPort extends Context.Service<
    FaultWireguardPort,
    FaultWireguardPortShape
>()('fleet/FaultWireguardPort') {
    static readonly live = class LiveFaultWireguardPort implements FaultWireguardPortShape {
        dropPeer(
            _target: SafeFaultTarget
        ): ReturnType<FaultWireguardPortShape['dropPeer']> {
            return livePortUnavailable(
                'wireguard-control',
                'WireGuard peer drop/restore'
            )
        }

        restorePeer(
            _target: SafeFaultTarget
        ): ReturnType<FaultWireguardPortShape['restorePeer']> {
            return livePortUnavailable(
                'wireguard-control',
                'WireGuard peer drop/restore'
            )
        }
    }
}

export type FaultApiDoorPortShape = {
    readonly blockDoor: (
        target: SafeFaultTarget
    ) => Effect.Effect<void, SafeFaultPortUnavailableError>
    readonly unblockDoor: (
        target: SafeFaultTarget
    ) => Effect.Effect<void, SafeFaultPortUnavailableError>
}

/**
 * Reversible API door lane block/unblock. The live implementation refuses by
 * name until a real capability is wired.
 */
export class FaultApiDoorPort extends Context.Service<
    FaultApiDoorPort,
    FaultApiDoorPortShape
>()('fleet/FaultApiDoorPort') {
    static readonly live = class LiveFaultApiDoorPort implements FaultApiDoorPortShape {
        blockDoor(
            _target: SafeFaultTarget
        ): ReturnType<FaultApiDoorPortShape['blockDoor']> {
            return livePortUnavailable(
                'api-door-control',
                'API door lane block/unblock'
            )
        }

        unblockDoor(
            _target: SafeFaultTarget
        ): ReturnType<FaultApiDoorPortShape['unblockDoor']> {
            return livePortUnavailable(
                'api-door-control',
                'API door lane block/unblock'
            )
        }
    }
}

export type DrillFactsPortShape = {
    readonly clusterNodes: () => Effect.Effect<SafeFaultClusterNodesFact>
    readonly backupFreshness: (input: {
        readonly maxAgeMs: number
    }) => Effect.Effect<SafeFaultBackupFreshnessFact>
    readonly blastRadius: (input: {
        readonly plan: readonly SafeFaultDrillPlanItem[]
    }) => Effect.Effect<SafeFaultBlastRadiusFact>
    readonly abortAvailability?: () => Effect.Effect<SafeFaultAbortAvailabilityFact>
}

/**
 * Live precondition fact source. No real cluster membership, backup freshness
 * or blast-radius source is wired here yet, so each fact is honestly reported
 * unavailable with its dependency + manual runbook path (never fabricated
 * healthy). Tests inject a fake with concrete facts.
 */
export class DrillFactsPort extends Context.Service<
    DrillFactsPort,
    DrillFactsPortShape
>()('fleet/DrillFactsPort') {
    static readonly live = class LiveDrillFactsPort implements DrillFactsPortShape {
        clusterNodes(): ReturnType<DrillFactsPortShape['clusterNodes']> {
            return Effect.succeed({
                available: false,
                dependency: 'cluster-membership',
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
                reason: 'No live Swarm cluster membership source is wired to safe-fault game day drills.',
            } satisfies SafeFaultClusterNodesFact)
        }

        backupFreshness(_input: {
            readonly maxAgeMs: number
        }): ReturnType<DrillFactsPortShape['backupFreshness']> {
            return Effect.succeed({
                available: false,
                dependency: 'platform-backup',
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
                reason: 'No live platform backup freshness source is wired to safe-fault game day drills.',
            } satisfies SafeFaultBackupFreshnessFact)
        }

        blastRadius(_input: {
            readonly plan: readonly SafeFaultDrillPlanItem[]
        }): ReturnType<DrillFactsPortShape['blastRadius']> {
            return Effect.succeed({
                available: false,
                dependency: 'drill-facts',
                manualPath: SAFE_FAULT_RUNBOOK_PATH,
                reason: 'No live blast-radius fact source is wired to safe-fault game day drills.',
            } satisfies SafeFaultBlastRadiusFact)
        }

        abortAvailability(): ReturnType<
            NonNullable<DrillFactsPortShape['abortAvailability']>
        > {
            return Effect.succeed({
                available: true,
            } satisfies SafeFaultAbortAvailabilityFact)
        }
    }
}

export type DrillClockPortShape = {
    readonly now: () => Date
    readonly wait: (ms: number) => Effect.Effect<void>
}

/** Real wall clock: `now` reads the system time; `wait` is a cancellable one-shot timer. */
export class DrillClockPort extends Context.Service<
    DrillClockPort,
    DrillClockPortShape
>()('fleet/DrillClockPort') {
    static readonly live = class LiveDrillClockPort implements DrillClockPortShape {
        now(): ReturnType<DrillClockPortShape['now']> {
            return new Date()
        }

        wait(ms: number): ReturnType<DrillClockPortShape['wait']> {
            return Effect.callback((resume, signal) => {
                const handle = setTimeout(
                    () => {
                        resume(Effect.void)
                    },
                    Math.max(0, ms)
                )
                signal.addEventListener(
                    'abort',
                    () => {
                        clearTimeout(handle)
                    },
                    {
                        once: true,
                    }
                )
            })
        }
    }
}
