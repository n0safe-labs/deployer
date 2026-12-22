import { Clock, Context, Duration, Effect } from 'effect'

import {
    nextRunAt,
    parseInterval,
    planScheduleTick,
} from '@deployer/capabilities'
import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'
import { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import {
    ServiceScheduleRepository,
    type ScheduleTickInput,
    type ServiceScheduleRepositoryRequirements,
} from '../../repositories/service-schedule.repository'

import { ServiceScheduleRunner } from '../service-schedule-runner/service-schedule-runner.service'
import {
    ServiceScheduleWakeup,
    type ServiceScheduleWakeupShape,
} from '../service-schedule-wakeup.service'
import { isServiceDraft } from '../../../deployment/rules/service-draft.guard'

type SchedulerRequirements =
    | ServiceScheduleRepository
    | ServiceScheduleRepositoryRequirements
    | ServiceScheduleRunner
    | EffectHost
    | LocalNodeConfig
    | ControlPlaneLeaderService

export type ServiceScheduleSchedulerShape = {
    /**
     * One decision cycle, with the instant it must wake again.
     *
     * The cycle never fails: a database or node-config read that fails is logged and turned into a
     * bounded recovery wake, because a scheduler that dies on one transient error stops every
     * schedule on the node. Returns `null` when nothing is scheduled; `run` turns that into a
     * bounded safety poll, so a schedule persisted after this read is still picked up.
     */
    readonly runCycle: () => Effect.Effect<
        Date | null,
        never,
        SchedulerRequirements
    >
    /**
     * The schedulers' whole life: one decision cycle, then wait for the earlier of the next
     * occurrence and a doorbell ring. There is no fixed tick and no startup sleep: a schedule that
     * is already due runs immediately, and one edited on a peer wakes this loop through NOTIFY.
     * With nothing due it polls on the bounded safety delay rather than sleeping forever.
     */
    readonly run: () => Effect.Effect<
        never,
        never,
        SchedulerRequirements | ServiceScheduleWakeup
    >
}

/**
 * The bounded safety wake. Used after a failure that prevented the clock from learning the real
 * next occurrence, and whenever there is nothing to wait for: a persisted schedule must never
 * sleep forever. A doorbell still shortens the wait.
 */
const RECOVERY_DELAY_MS = 30_000

/**
 * The duty lease this clock holds. It must not share the default control-plane lease: an
 * unrelated supervisor winning that lock would gate every schedule on the node, and this clock
 * winning it would keep the supervisor out.
 */
const SERVICE_SCHEDULE_LEASE = 'runtime/service-schedules'

/**
 * A dispatch that failed after the cycle read a due occurrence retries on this delay rather than at
 * the next occurrence: the run row is the durable record, so losing an interval to a transient write
 * failure would be the worse answer.
 */
const DISPATCH_RETRY_MS = 5_000

/**
 * How late a due occurrence may be before it counts as missed.
 *
 * An interval gets two of its own periods (a slow 1h job may legitimately be a few
 * minutes late); a cron gets a flat two minutes doubled to the five-minute floor. The
 * floor is what keeps a 30-second interval from turning one delayed tick into a skip.
 */
const MISSED_GRACE_FLOOR_MS = 5 * 60_000
const CRON_MISSED_GRACE_MS = Math.max(2 * 60_000, MISSED_GRACE_FLOOR_MS)
/** The latest-missed-slot walk is bounded; slot identity is informational, not a cursor. */
const MAX_SLOT_STEPS = 1_000

const missedGraceMs = (schedule: ScheduleTickInput['schedule']): number => {
    if (schedule.kind !== 'interval') return CRON_MISSED_GRACE_MS
    const interval = parseInterval(schedule.expression)
    return 'seconds' in interval
        ? Math.max(2 * interval.seconds * 1000, MISSED_GRACE_FLOOR_MS)
        : CRON_MISSED_GRACE_MS
}

const missedBy = (
    schedule: ScheduleTickInput['schedule'],
    scheduledFor: Date,
    now: Date
): boolean => now.getTime() - scheduledFor.getTime() > missedGraceMs(schedule)

/**
 * The newest occurrence at or before `now`, walking forward from the first due slot.
 * `run_once` fires this slot, so its ledger row names when the work was actually due
 * rather than the stale first missed occurrence.
 */
const latestDueSlot = (
    schedule: ScheduleTickInput['schedule'],
    firstDue: Date,
    now: Date
): Date => {
    let slot = firstDue
    for (let step = 0; step < MAX_SLOT_STEPS; step += 1) {
        const next = nextRunAt(
            {
                kind: schedule.kind,
                expression: schedule.expression,
                timezone: schedule.timezone,
            },
            slot
        )
        if (!next.ok || next.at.getTime() > now.getTime()) break
        slot = next.at
    }
    return slot
}

const earliestWake = (
    inputs: readonly ScheduleTickInput[],
    now: Date,
    includeDue: boolean
): Date | null => {
    let earliest: Date | null = null
    for (const input of inputs) {
        const anchor = input.lastRunAt ?? input.schedule.createdAt
        const next = nextRunAt(
            {
                kind: input.schedule.kind,
                expression: input.schedule.expression,
                timezone: input.schedule.timezone,
            },
            anchor
        )
        if (!next.ok) continue

        let at: Date
        if (next.at.getTime() > now.getTime()) {
            at = next.at
        } else if (includeDue) {
            // The leader is responsible for this occurrence. A cycle that did not act on it (a
            // transient write failure) must come straight back, not wait an interval.
            at = now
        } else {
            // A gated replica must not hot-loop on an occurrence somebody else owns: it wakes at
            // the next occurrence after now, and the lifecycle/doorbell wakes it sooner if it wins
            // the lease.
            const future = nextRunAt(
                {
                    kind: input.schedule.kind,
                    expression: input.schedule.expression,
                    timezone: input.schedule.timezone,
                },
                now
            )
            if (!future.ok) continue
            at = future.at
        }

        if (earliest === null || at.getTime() < earliest.getTime()) {
            earliest = at
        }
    }
    return earliest
}

export class ServiceScheduleScheduler extends Context.Service<
    ServiceScheduleScheduler,
    ServiceScheduleSchedulerShape
>()('runtime/ServiceScheduleScheduler') {
    static readonly live = class ServiceScheduleSchedulerImpl implements ServiceScheduleSchedulerShape {
        /**
         * The node gate: a node that has not finished setup cannot be trusted to run a workload (no
         * platform secret, no overlay membership), so its clocks stay quiet.
         */
        private nodeConfigured(): Effect.Effect<
            boolean,
            never,
            LocalNodeConfig
        > {
            return Effect.gen(function* () {
                const node = yield* LocalNodeConfig
                const row = yield* node
                    .find()
                    .pipe(Effect.orElseSucceed(() => null))
                return row?.setupState === 'setup_done'
            })
        }

        /**
         * The advisory-lock gate: one replica runs the clocks, the others only sleep. The lease is a
         * named Postgres session lock, so it cannot be split by a network blip the way an in-process
         * flag could, and it never contends with the control-plane duty for the default lease.
         */
        private holdsLease(): Effect.Effect<
            boolean,
            never,
            ControlPlaneLeaderService
        > {
            return Effect.gen(function* () {
                const leader = yield* ControlPlaneLeaderService
                if (leader.isLeader(SERVICE_SCHEDULE_LEASE)) return true
                return yield* leader
                    .tryAcquire(SERVICE_SCHEDULE_LEASE)
                    .pipe(Effect.orElseSucceed(() => false))
            })
        }

        /**
         * Gives this process's duty lease back. A node that held the lease and then regressed
         * (failed upgrade, setup reset) must not park it until module destroy, because every
         * configured replica would stay gated out. Releasing a lease this process does not hold is
         * a no-op.
         */
        private releaseLease(): Effect.Effect<
            void,
            never,
            ControlPlaneLeaderService
        > {
            return Effect.gen(function* () {
                const leader = yield* ControlPlaneLeaderService
                yield* leader.release(SERVICE_SCHEDULE_LEASE)
            })
        }

        private now(): Effect.Effect<Date> {
            return Effect.map(Clock.currentTimeMillis, (ms) => new Date(ms))
        }

        private readInputs(): Effect.Effect<
            { readonly inputs: ScheduleTickInput[]; readonly failed: boolean },
            never,
            ServiceScheduleRepository | ServiceScheduleRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const schedules = yield* ServiceScheduleRepository
                return yield* schedules.listTickInputs().pipe(
                    Effect.map((inputs) => ({ inputs, failed: false })),
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Schedule cycle could not read schedules: ${String(error)}`
                        ).pipe(Effect.as({ inputs: [], failed: true }))
                    )
                )
            })
        }

        /**
         * Settles a run that outlived its schedule's TTL, so a crashed attempt cannot block overlap
         * forever. Returns the history the pure planner should see: a dead run no longer counts.
         */
        private reap(
            now: Date,
            inputs: readonly ScheduleTickInput[]
        ): Effect.Effect<
            ScheduleTickInput[],
            never,
            ServiceScheduleRepository | ServiceScheduleRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const schedules = yield* ServiceScheduleRepository
                const live: ScheduleTickInput[] = []
                for (const input of inputs) {
                    const alive: ScheduleTickInput['running'][number][] = []
                    for (const running of input.running) {
                        const since = running.startedAt ?? running.createdAt
                        if (
                            now.getTime() - since.getTime() >
                            input.schedule.ttlSeconds * 1000
                        ) {
                            yield* schedules
                                .finishRun(running.id, {
                                    status: 'failed',
                                    finishedAt: now,
                                    error: `the run exceeded its ${String(
                                        input.schedule.ttlSeconds
                                    )}s TTL and was stopped`,
                                })
                                .pipe(Effect.ignore)
                        } else {
                            alive.push(running)
                        }
                    }
                    live.push({ ...input, running: alive })
                }
                return live
            })
        }

        runCycle(): ReturnType<ServiceScheduleSchedulerShape['runCycle']> {
            return Effect.gen({ self: this }, function* () {
                const now = yield* this.now()
                // The node gate runs BEFORE the lease. An unconfigured node must not even ask for
                // the duty: it would hold a session lock it never uses, and because the lease is
                // otherwise released only on module destroy, it would starve every configured
                // replica in the `!active` branch that reads `isLeader` and short-circuits true.
                const nodeConfigured = yield* this.nodeConfigured()
                let leader = false
                if (nodeConfigured) {
                    leader = yield* this.holdsLease()
                } else {
                    // A node that acquired the lease and then regressed must hand it back so a
                    // configured replica can take over on its next cycle.
                    yield* this.releaseLease()
                }
                const read = yield* this.readInputs()
                if (read.failed) {
                    return new Date(now.getTime() + RECOVERY_DELAY_MS)
                }
                // A paused schedule is out of the due scan entirely: it neither fires nor
                // accumulates skipped rows while an operator holds it. The repository also
                // filters, so a peer that paused between the read and the plan cannot race
                // this decision; `resume` rings the doorbell so the clock looks again.
                const inputs = read.inputs.filter(
                    (input) =>
                        input.schedule.pausedAt === null &&
                        !isServiceDraft(input.serviceState)
                )
                const active = nodeConfigured && leader

                if (!active) {
                    // A node still in setup cannot run a persisted schedule. It must keep asking
                    // instead of parking until that schedule's next occurrence (or forever when the
                    // expression has none), because completing setup is what makes the work
                    // runnable. A doorbell still wakes it sooner.
                    if (!nodeConfigured) {
                        return new Date(now.getTime() + RECOVERY_DELAY_MS)
                    }
                    return earliestWake(inputs, now, false)
                }

                const alive = yield* this.reap(now, inputs)

                const decisions = planScheduleTick({
                    now,
                    nodeConfigured,
                    leader,
                    schedules: alive.map((input) => ({
                        schedule: {
                            id: input.schedule.id,
                            name: input.schedule.name,
                            enabled: input.schedule.enabled,
                            kind: input.schedule.kind,
                            expression: input.schedule.expression,
                            timezone: input.schedule.timezone,
                            overlap: input.schedule.overlap,
                            ttlSeconds: input.schedule.ttlSeconds,
                            createdAt: input.schedule.createdAt,
                            lastRunAt: input.lastRunAt,
                        },
                        running: input.running.map((running) => ({
                            id: running.id,
                            startedAt: running.startedAt,
                        })),
                    })),
                })

                let acted = false
                const dispatchFailures: unknown[] = []
                const schedules = yield* ServiceScheduleRepository
                const byId = new Map(
                    alive.map((input) => [input.schedule.id, input.schedule])
                )
                const recordSkip = (
                    decision: Extract<
                        (typeof decisions)[number],
                        { action: 'skip' }
                    >,
                    error: string | null
                ) =>
                    Effect.gen(function* () {
                        if (decision.scheduledFor === null) return
                        acted = true
                        yield* schedules
                            .createRun({
                                scheduleId: decision.scheduleId,
                                trigger: 'clock',
                                status: 'skipped',
                                actor: null,
                                scheduledFor: decision.scheduledFor,
                                attempt: 1,
                                error,
                            })
                            .pipe(
                                Effect.catchCause((cause) =>
                                    Effect.logWarning(
                                        `Schedule ${decision.scheduleId} skip could not be recorded: ${String(cause)}`
                                    ).pipe(
                                        Effect.andThen(
                                            Effect.sync(() => {
                                                dispatchFailures.push(cause)
                                            })
                                        )
                                    )
                                )
                            )
                        yield* Effect.logInfo(
                            `Schedule ${decision.scheduleId} skipped: ${error ?? decision.reason}`
                        )
                    })

                for (const decision of decisions) {
                    const schedule = byId.get(decision.scheduleId)
                    if (schedule === undefined) continue

                    if (decision.action === 'skip') {
                        // A due occurrence that was skipped is history: recording it also moves
                        // the anchor, so the same occurrence is not re-decided by the next wake.
                        // A paused schedule never reaches here (filtered above). The
                        // `missed_run` sentence is reserved for the policy that drops a
                        // late slot: an overlap or disabled skip keeps its own reason (the
                        // log line below) instead of being mislabelled as a missed run.
                        const missed =
                            schedule.missedRunPolicy === 'skip' &&
                            decision.scheduledFor !== null &&
                            missedBy(schedule, decision.scheduledFor, now)
                        yield* recordSkip(
                            decision,
                            missed ? 'missed_run: skipped by policy' : null
                        )
                        continue
                    }

                    const missed = missedBy(
                        schedule,
                        decision.scheduledFor,
                        now
                    )
                    if (missed && schedule.missedRunPolicy === 'skip') {
                        // The slot is dropped once; the run row is the record and moves
                        // the anchor, so the next wake evaluates the following occurrence.
                        acted = true
                        yield* schedules
                            .createRun({
                                scheduleId: decision.scheduleId,
                                trigger: 'clock',
                                status: 'skipped',
                                actor: null,
                                scheduledFor: decision.scheduledFor,
                                attempt: 1,
                                error: 'missed_run: skipped by policy',
                            })
                            .pipe(
                                Effect.catchCause((cause) =>
                                    Effect.logWarning(
                                        `Schedule ${decision.scheduleId} missed slot could not be recorded: ${String(cause)}`
                                    ).pipe(
                                        Effect.andThen(
                                            Effect.sync(() => {
                                                dispatchFailures.push(cause)
                                            })
                                        )
                                    )
                                )
                            )
                        yield* Effect.logInfo(
                            `Schedule ${decision.scheduleId} missed its slot and policy is skip`
                        )
                        continue
                    }

                    // `run_once` fires exactly one run for the newest due slot; a collector
                    // would need a queue and is deliberately not offered.
                    const scheduledFor = missed
                        ? latestDueSlot(schedule, decision.scheduledFor, now)
                        : decision.scheduledFor

                    acted = true
                    const runner = yield* ServiceScheduleRunner
                    yield* runner
                        .startRun({
                            scheduleId: decision.scheduleId,
                            trigger: 'clock',
                            actor: null,
                            scheduledFor,
                            ...(decision.action === 'replace'
                                ? { replaceRunId: decision.runId }
                                : {}),
                        })
                        .pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `Schedule ${decision.scheduleId} could not be started: ${String(cause)}`
                                ).pipe(
                                    Effect.andThen(
                                        Effect.sync(() => {
                                            dispatchFailures.push(cause)
                                        })
                                    )
                                )
                            )
                        )
                }

                if (dispatchFailures.length > 0) {
                    return new Date(now.getTime() + DISPATCH_RETRY_MS)
                }

                // The anchor for a schedule that just ran/skipped is the run row's own creation
                // time, written by the repository. Re-reading is the only way to see that commit
                // without keeping a second, drift-prone copy of it in memory.
                if (acted) {
                    const refreshed = yield* this.readInputs()
                    return refreshed.failed
                        ? new Date(now.getTime() + RECOVERY_DELAY_MS)
                        : earliestWake(refreshed.inputs, now, true)
                }
                return earliestWake(alive, now, true)
            })
        }

        /** Kept as the old name for callers that want one cycle; it is no longer an interval tick. */
        runTick(): ReturnType<ServiceScheduleSchedulerShape['runCycle']> {
            return this.runCycle()
        }

        run(): ReturnType<ServiceScheduleSchedulerShape['run']> {
            return Effect.gen({ self: this }, function* () {
                const wakeup: ServiceScheduleWakeupShape =
                    yield* ServiceScheduleWakeup
                yield* Effect.forever(
                    Effect.gen({ self: this }, function* () {
                        const startedAt = yield* this.now()
                        const next = yield* this.runCycle().pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `Schedule cycle failed; retrying after the bounded recovery delay: ${String(cause)}`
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
                        // A null next means nothing is due yet: poll on the bounded safety
                        // delay instead of parking on `Effect.never`, so a schedule persisted
                        // after this cycle's read (or a node that finishes setup) cannot leave
                        // the clock asleep. The doorbell still wins the race when it rings.
                        const delayMs =
                            next === null
                                ? RECOVERY_DELAY_MS
                                : Math.max(0, next.getTime() - now.getTime())
                        yield* Effect.raceFirst(
                            wakeup.await(),
                            Effect.sleep(Duration.millis(delayMs))
                        )
                    })
                )
                return yield* Effect.never
            })
        }
    }
}

export const SERVICE_SCHEDULE_LOOP = Symbol('runtime:service-schedule-loop')

/**
 * Forks the clock with the module and stops it with the application. The loop now sleeps until
 * the next occurrence (or a wake-up), so there is no interval to configure and no start-up delay.
 */
export function startServiceScheduleScheduler(host: EffectHostShape) {
    const stop = host.fork(
        'runtime/service-schedule-scheduler',
        Effect.gen(function* () {
            const scheduler = yield* ServiceScheduleScheduler
            yield* scheduler.run()
        })
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
