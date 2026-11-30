import { Context, Effect, Schedule } from 'effect'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'
import { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import { planScheduleTick } from '@deployer/capabilities'

import {
    ServiceScheduleRepository,
    type ScheduleTickInput,
    type ServiceScheduleRepositoryRequirements,
} from '../repositories/service-schedule.repository'

import { ServiceScheduleRunner } from './service-schedule-runner.service'

export type ServiceScheduleSchedulerShape = {
    /**
     * One tick: reap dead runs, decide which due schedules run, claim their runs and hand
     * each to the fiber host.
     *
     * Never fails. A tick that cannot read the database or the node's config does
     * nothing — a scheduler is best-effort by design, and the next tick retries.
     */
    readonly runTick: () => Effect.Effect<
        void,
        never,
        | ServiceScheduleRepository
        | ServiceScheduleRepositoryRequirements
        | ServiceScheduleRunner
        | EffectHost
        | LocalNodeConfig
        | ControlPlaneLeaderService
    >
}

export const SCHEDULE_TICK_INTERVAL_MS = 30_000

/** The interval between ticks; a spec may shrink it. */
const STARTUP_DELAY_MS = 10_000

export class ServiceScheduleScheduler extends Context.Service<
    ServiceScheduleScheduler,
    ServiceScheduleSchedulerShape
>()('runtime/ServiceScheduleScheduler') {
    static readonly live = class ServiceScheduleSchedulerImpl implements ServiceScheduleSchedulerShape {
        /**
         * The node gate: a node that has not finished setup cannot be trusted to run a
         * workload (no platform secret, no overlay membership), so its clocks stay quiet.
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
         * The advisory-lock gate: one replica runs the clocks, the others only log. The
         * lease is a Postgres session lock, so it cannot be split by a network blip the
         * way an in-process flag could.
         */
        private holdsLease(): Effect.Effect<
            boolean,
            never,
            ControlPlaneLeaderService
        > {
            return Effect.gen(function* () {
                const leader = yield* ControlPlaneLeaderService
                if (leader.isLeader()) return true
                return yield* leader
                    .tryAcquire()
                    .pipe(Effect.orElseSucceed(() => false))
            })
        }

        runTick(): ReturnType<ServiceScheduleSchedulerShape['runTick']> {
            return Effect.gen({ self: this }, function* () {
                const now = new Date()
                const schedules = yield* ServiceScheduleRepository

                const nodeConfigured = yield* this.nodeConfigured()
                const leader = yield* this.holdsLease()
                if (!nodeConfigured || !leader) {
                    yield* Effect.logDebug(
                        `Schedule tick skipped: nodeConfigured=${String(nodeConfigured)} leader=${String(leader)}`
                    )
                    return
                }

                const inputs = yield* schedules
                    .listTickInputs()
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Schedule tick could not read schedules: ${String(error)}`
                            ).pipe(Effect.as([] as ScheduleTickInput[]))
                        )
                    )
                if (inputs.length === 0) return

                // TTL: a run that outlived its schedule's lifetime is dead. Settling it
                // here is what stops a crashed attempt from blocking overlap forever.
                for (const input of inputs) {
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
                        }
                    }
                }

                const decisions = planScheduleTick({
                    now,
                    nodeConfigured,
                    leader,
                    schedules: inputs.map((input) => ({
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
                        // A run the reaper just settled no longer blocks the occurrence.
                        running: input.running
                            .filter(
                                (running) =>
                                    now.getTime() -
                                        (
                                            running.startedAt ??
                                            running.createdAt
                                        ).getTime() <=
                                    input.schedule.ttlSeconds * 1000
                            )
                            .map((running) => ({
                                id: running.id,
                                startedAt: running.startedAt,
                            })),
                    })),
                })

                for (const decision of decisions) {
                    if (decision.action === 'skip') {
                        // A due occurrence that was skipped is history: recording it also
                        // moves the anchor, so the same occurrence is not re-decided every tick.
                        if (decision.scheduledFor !== null) {
                            yield* schedules
                                .createRun({
                                    scheduleId: decision.scheduleId,
                                    trigger: 'clock',
                                    status: 'skipped',
                                })
                                .pipe(Effect.ignore)
                        }
                        yield* Effect.logInfo(
                            `Schedule ${decision.scheduleId} skipped: ${decision.reason}`
                        )
                        continue
                    }

                    const runner = yield* ServiceScheduleRunner
                    yield* runner.startRun({
                        scheduleId: decision.scheduleId,
                        trigger: 'clock',
                        ...(decision.action === 'replace'
                            ? { replaceRunId: decision.runId }
                            : {}),
                    })
                }
            })
        }
    }
}

export const SERVICE_SCHEDULE_LOOP = Symbol('runtime:service-schedule-loop')

/**
 * Starts the clock when the module is built and stops it with the application, matching
 * the retention and GC sweeps: the returned handle carries the shutdown hook Nest calls.
 */
export function startServiceScheduleScheduler(
    host: EffectHostShape,
    intervalMs: number = SCHEDULE_TICK_INTERVAL_MS,
    initialDelayMs: number = STARTUP_DELAY_MS
) {
    const stop = host.fork(
        'runtime/service-schedule-scheduler',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    Effect.gen(function* () {
                        const scheduler = yield* ServiceScheduleScheduler
                        yield* scheduler.runTick()
                    }).pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Schedule tick failed: ${String(cause)}`
                            )
                        )
                    ),
                    Schedule.spaced(intervalMs)
                )
            )
        )
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
        intervalMs,
    }
}
