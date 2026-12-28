import { Clock, Context, Duration, Effect } from 'effect'

import type { EffectHostShape } from '@deployer/nest-effect'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { RunbookRepository } from '../../repositories/runbook.repository'
import { RunbookDispatchPort } from '../../runbook.ports'
import { planRunbookScheduleTick } from '../../runbook.rules'

import { RunbookService } from '../runbook/runbook.service'

/**
 * The schedule trigger's clock.
 *
 * ── WHY A LEASE ────────────────────────────────────────────────────────────
 * Every runtime replica runs this loop. A named Postgres session lease makes
 * exactly one of them decide a slot; the others sleep. The lease is distinct
 * from the schedule-workload and control-plane leases, so an unrelated
 * supervisor winning its own lock cannot silence runbooks.
 *
 * ── WHY IT SLEEPS UNTIL THE NEXT OCCURRENCE ───────────────────────────────
 * There is no fixed tick. The cycle returns the earliest next occurrence (or a
 * bounded safety wake when there is nothing to wait for), and `run` sleeps for
 * that long. A slot is fired once: the run records `summary.scheduledFor` and
 * the next cycle's anchor is the run's own creation time, so a crash or a
 * duplicate dispatch cannot replay the same slot.
 */

type Requirements =
    | RunbookRepository
    | DatabasePort
    | RunbookService
    | RunbookDispatchPort
    | ProjectAccessService
    | ProjectAccessRepository
    | ControlPlaneLeaderService

function needsDispatchRetry(
    dispatchFailed: boolean,
    alreadyConsumed: boolean
): boolean {
    return dispatchFailed || alreadyConsumed
}

export type RunbookSchedulerShape = {
    readonly runCycle: () => Effect.Effect<Date | null, never, Requirements>
    readonly run: () => Effect.Effect<never, never, Requirements>
}

/** Bounded safety wake when nothing is schedulable or a read failed. */
const RECOVERY_DELAY_MS = 30_000

/** A dispatch failure retries soon; the slot row makes the retry idempotent. */
const DISPATCH_RETRY_MS = 5_000

/**
 * The duty lease. Deliberately not the default control-plane lease: an
 * unrelated supervisor must not gate runbook schedules.
 */
const RUNBOOK_SCHEDULE_LEASE = 'runtime/runbook-schedules'

export class RunbookScheduler extends Context.Service<
    RunbookScheduler,
    RunbookSchedulerShape
>()('runtime/RunbookScheduler') {
    static readonly live = class RunbookSchedulerImpl implements RunbookSchedulerShape {
        private now(): Effect.Effect<Date> {
            return Effect.map(Clock.currentTimeMillis, (ms) => new Date(ms))
        }

        private holdsLease(): Effect.Effect<
            boolean,
            never,
            ControlPlaneLeaderService
        > {
            return Effect.gen(function* () {
                const leader = yield* ControlPlaneLeaderService
                if (leader.isLeader(RUNBOOK_SCHEDULE_LEASE)) return true
                return yield* leader
                    .tryAcquire(RUNBOOK_SCHEDULE_LEASE)
                    .pipe(Effect.orElseSucceed(() => false))
            })
        }

        runCycle(): ReturnType<RunbookSchedulerShape['runCycle']> {
            return Effect.gen({ self: this }, function* () {
                const now = yield* this.now()
                const leader = yield* this.holdsLease()
                if (!leader) {
                    return new Date(now.getTime() + RECOVERY_DELAY_MS)
                }

                const repository = yield* RunbookRepository
                const read = yield* repository.listScheduleInputs().pipe(
                    Effect.map((inputs) => ({
                        inputs,
                        failed: false as const,
                    })),
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Runbook schedule cycle could not read runbooks: ${String(error)}`
                        ).pipe(
                            Effect.as({
                                inputs: [] as const,
                                failed: true as const,
                            })
                        )
                    )
                )
                if (read.failed) {
                    return new Date(now.getTime() + RECOVERY_DELAY_MS)
                }

                // Expiry is a clock duty too: a run parked on an approval whose
                // deadline passed must become cancelled even if nobody opens the
                // screen that would have evaluated it.
                const service = yield* RunbookService
                yield* service
                    .expireStaleApprovals({ now })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Runbook approval reaper failed: ${String(cause)}`
                            )
                        )
                    )

                const tick = planRunbookScheduleTick({
                    now,
                    inputs: read.inputs.map((input) => ({
                        runbook: {
                            id: input.runbook.id,
                            enabled: input.runbook.enabled,
                            triggerKind: input.runbook.triggerKind,
                            triggerConfig: input.runbook.triggerConfig,
                            createdAt: input.runbook.createdAt,
                        },
                        lastRunAt: input.lastRunAt,
                    })),
                })

                const wakeAt = tick.nextWakeAt
                let dispatchFailed = false
                let alreadyConsumed = false
                for (const decision of tick.decisions) {
                    const consumed = yield* repository
                        .hasRunForSlot(
                            decision.runbookId,
                            decision.scheduledFor.toISOString()
                        )
                        .pipe(Effect.orElseSucceed(() => true))
                    if (consumed) {
                        alreadyConsumed = true
                        continue
                    }
                    yield* service
                        .triggerSchedule({
                            id: decision.runbookId,
                            scheduledFor: decision.scheduledFor,
                            now,
                        })
                        .pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `Runbook ${decision.runbookId} could not be triggered: ${String(cause)}`
                                ).pipe(
                                    Effect.andThen(
                                        Effect.sync(() => {
                                            dispatchFailed = true
                                        })
                                    )
                                )
                            )
                        )
                }

                if (needsDispatchRetry(dispatchFailed, alreadyConsumed)) {
                    return new Date(now.getTime() + DISPATCH_RETRY_MS)
                }
                return wakeAt
            })
        }

        run(): ReturnType<RunbookSchedulerShape['run']> {
            return Effect.gen({ self: this }, function* () {
                yield* Effect.forever(
                    Effect.gen({ self: this }, function* () {
                        const startedAt = yield* this.now()
                        const next = yield* this.runCycle().pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `Runbook schedule cycle failed; retrying after the bounded recovery delay: ${String(cause)}`
                                ).pipe(
                                    Effect.as(
                                        new Date(
                                            startedAt.getTime() +
                                                RECOVERY_DELAY_MS
                                        )
                                    )
                                )
                            )
                        )
                        const now = yield* this.now()
                        const delayMs =
                            next === null
                                ? RECOVERY_DELAY_MS
                                : Math.max(0, next.getTime() - now.getTime())
                        yield* Effect.sleep(Duration.millis(delayMs))
                    })
                )
                return yield* Effect.never
            })
        }
    }
}

export const RUNBOOK_SCHEDULE_LOOP = Symbol('runtime:runbook-schedule-loop')

/** Forks the clock with the module and stops it with the application. */
export function startRunbookScheduler(host: EffectHostShape) {
    const stop = host.fork(
        'runtime/runbook-scheduler',
        Effect.gen(function* () {
            const scheduler = yield* RunbookScheduler
            yield* scheduler.run()
        })
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
