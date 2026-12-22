import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import {
    ReplicaDutyNotLeader,
    ReplicaStaleFence,
} from './replica-fanout.errors'

import type { SingletonDutyFenceRepositoryShape } from './singleton-duty.repository'

export const SINGLETON_DUTY_TTL_MS = 30_000

/**
 * Shape of `ControlPlaneLeaderService` this guard needs. Injecting this port
 * lets a duty use the shared control-plane election instead of a second fence
 * table, while the default implementation uses the persisted fence repository.
 */
export type SingletonLeaderPort = {
    readonly isLeader: (lease?: string) => boolean
    readonly epoch: (lease?: string) => number
    readonly tryAcquire: (lease?: string) => Effect.Effect<boolean, unknown>
}

export type SingletonDutyOptions = {
    readonly holderId?: string
    readonly leader?: SingletonLeaderPort
    readonly now?: () => Date
    readonly ttlMs?: number
}

export type SingletonDutyShape = {
    readonly holderId: string
    readonly runAsLeader: <A, E, R>(
        duty: string,
        run: (epoch: number) => Effect.Effect<A, E, R>
    ) => Effect.Effect<
        A,
        E | ReplicaDutyNotLeader | ReplicaStaleFence | StorageFailure,
        R
    >
    readonly recordFence: (
        duty: string,
        epoch: number
    ) => Effect.Effect<number, ReplicaStaleFence | StorageFailure>
    readonly release: (
        duty: string,
        epoch: number
    ) => Effect.Effect<void, StorageFailure>
}

/**
 * Leader/fencing guard for singleton duties.
 *
 * `runAsLeader` executes its callback only when this replica holds the duty and
 * passes the fencing epoch the callback must carry on writes. With the
 * persisted repository the epoch comes from a new `replica_singleton_fences`
 * row; with an injected leader port it comes from that election. A callback
 * that tries to write with an older epoch is refused by `recordFence` with
 * `ReplicaStaleFence`.
 */
export class SingletonDuty extends Context.Service<
    SingletonDuty,
    SingletonDutyShape
>()('fleet/SingletonDuty') {
    static readonly live = class SingletonDutyImpl implements SingletonDutyShape {
        readonly holderId: string
        private readonly leader: SingletonLeaderPort | undefined
        private readonly now: () => Date
        private readonly ttlMs: number

        constructor(
            private readonly repository?: SingletonDutyFenceRepositoryShape,
            options: SingletonDutyOptions = {}
        ) {
            this.holderId = options.holderId ?? randomUUID()
            this.leader = options.leader
            this.now = options.now ?? (() => new Date())
            this.ttlMs = options.ttlMs ?? SINGLETON_DUTY_TTL_MS
        }

        runAsLeader<A, E, R>(
            duty: string,
            run: (epoch: number) => Effect.Effect<A, E, R>
        ): Effect.Effect<
            A,
            E | ReplicaDutyNotLeader | ReplicaStaleFence | StorageFailure,
            R
        > {
            return Effect.gen({ self: this }, function* () {
                const leader = this.leader
                if (leader !== undefined) {
                    const leading = yield* leader
                        .tryAcquire(duty)
                        .pipe(Effect.orElseSucceed(() => false))
                    if (!leading || !leader.isLeader(duty)) {
                        return yield* Effect.fail(
                            new ReplicaDutyNotLeader({
                                duty,
                                reason: 'Another replica holds this duty.',
                            })
                        )
                    }
                    const epoch = leader.epoch(duty)
                    if (epoch <= 0) {
                        return yield* Effect.fail(
                            new ReplicaDutyNotLeader({
                                duty,
                                reason: 'The leader port returned no fencing epoch.',
                            })
                        )
                    }
                    return yield* run(epoch)
                }
                const repository = this.repository
                if (repository === undefined) {
                    return yield* Effect.fail(
                        new ReplicaDutyNotLeader({
                            duty,
                            reason: 'No leader port or fence repository is configured.',
                        })
                    )
                }
                const grant = yield* repository.acquire({
                    duty,
                    holderId: this.holderId,
                    now: this.now(),
                    ttlMs: this.ttlMs,
                })
                if (grant === null) {
                    return yield* Effect.fail(
                        new ReplicaDutyNotLeader({
                            duty,
                            reason: 'Another replica holds an active fence for this duty.',
                        })
                    )
                }
                return yield* run(grant.epoch).pipe(
                    Effect.ensuring(
                        repository
                            .release({
                                duty,
                                holderId: this.holderId,
                                epoch: grant.epoch,
                                now: this.now(),
                            })
                            .pipe(
                                Effect.catch((cause) =>
                                    Effect.logWarning(
                                        `Could not release singleton duty ${duty}: ${String(cause)}`
                                    )
                                )
                            )
                    )
                )
            })
        }

        recordFence(
            duty: string,
            epoch: number
        ): ReturnType<SingletonDutyShape['recordFence']> {
            return Effect.gen({ self: this }, function* () {
                const leader = this.leader
                if (leader !== undefined) {
                    if (
                        !leader.isLeader(duty) ||
                        leader.epoch(duty) !== epoch
                    ) {
                        return yield* Effect.fail(
                            new ReplicaStaleFence({
                                duty,
                                epoch,
                                reason: 'The fencing epoch is no longer current.',
                            })
                        )
                    }
                    return epoch
                }
                const repository = this.repository
                if (repository === undefined) {
                    return yield* Effect.fail(
                        new ReplicaStaleFence({
                            duty,
                            epoch,
                            reason: 'No fence repository is configured.',
                        })
                    )
                }
                const grant = yield* repository.recordFence({
                    duty,
                    holderId: this.holderId,
                    epoch,
                    now: this.now(),
                    ttlMs: this.ttlMs,
                })
                if (grant === null) {
                    return yield* Effect.fail(
                        new ReplicaStaleFence({
                            duty,
                            epoch,
                            expectedEpoch: epoch,
                            reason: 'The fence is released, expired, or owned by another holder.',
                        })
                    )
                }
                return grant.epoch
            })
        }

        release(
            duty: string,
            epoch: number
        ): ReturnType<SingletonDutyShape['release']> {
            const repository = this.repository
            if (repository === undefined) return Effect.void
            return repository.release({
                duty,
                holderId: this.holderId,
                epoch,
                now: this.now(),
            })
        }
    }
}
