import { nextRunAt } from '@deployer/capabilities'
import { Cause, Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { BackgroundDatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    MAINTENANCE_INTERVAL_MS,
    PRUNE_BATCH_SIZE,
    TERMINAL_RETENTION_MS,
    toScheduleSpec,
} from '../job-queue.policy'
import { JobQueueRepository } from '../repositories/job-queue.repository'

export type JobQueueMaintenanceRequirements =
    JobQueueRepository | BackgroundDatabasePort

export type JobQueueMaintenanceServiceShape =
    ServiceLifecycleShape<JobQueueMaintenanceRequirements> & {
        /** One sweep, exposed so a spec can run it without a timer. */
        readonly runOnce: (
            now?: Date
        ) => Effect.Effect<void, never, JobQueueMaintenanceRequirements>
    }

export type JobQueueMaintenanceServiceOptions = {
    readonly intervalMs?: number
    readonly now?: () => Date
}

/**
 * The jobs maintenance loop: materialise due schedules, reap expired leases,
 * prune old terminal rows. Every step is best-effort so one failing sweep
 * never kills the loop or prevents the later steps from running.
 */
export class JobQueueMaintenanceService extends Context.Service<
    JobQueueMaintenanceService,
    JobQueueMaintenanceServiceShape
>()('jobs/JobQueueMaintenanceService') {
    static readonly live = class JobQueueMaintenanceServiceImpl implements JobQueueMaintenanceServiceShape {
        constructor(
            private readonly options: JobQueueMaintenanceServiceOptions = {}
        ) {}

        runOnce(
            now?: Date
        ): ReturnType<JobQueueMaintenanceServiceShape['runOnce']> {
            const at = now ?? this.options.now?.() ?? new Date()
            return Effect.gen({ self: this }, function* () {
                const repository = yield* JobQueueRepository

                // ponytail: at most one occurrence per due schedule per tick;
                // nextRunAt advances from scheduledFor so a backlog catches up
                // gradually. Add catch-up/coalescing policy if bursts matter.
                yield* Effect.gen(function* () {
                    const due = yield* repository.listDueSchedules(at)
                    for (const schedule of due) {
                        const scheduledFor = new Date(schedule.nextRunAt)
                        const result = nextRunAt(
                            toScheduleSpec(
                                schedule.scheduleKind,
                                schedule.expression,
                                schedule.timezone
                            ),
                            scheduledFor
                        )
                        if (!result.ok) {
                            yield* Effect.logWarning(
                                `Job queue schedule ${schedule.id} (${schedule.queue}/${schedule.name}) skipped: ${result.reason}`
                            )
                            continue
                        }
                        yield* repository.materializeSchedule({
                            schedule,
                            scheduledFor,
                            nextRunAt: result.at,
                            now: at,
                        })
                    }
                }).pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Job queue schedule materialization failed: ${String(error)}`
                        )
                    )
                )

                yield* repository
                    .reapExpiredLeases({}, at)
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Job queue lease reap failed: ${String(error)}`
                            )
                        )
                    )

                // ponytail: one prune batch per tick; loop batches when a
                // backlog exceeds PRUNE_BATCH_SIZE in a single interval.
                const cutoff = new Date(at.getTime() - TERMINAL_RETENTION_MS)
                yield* repository
                    .pruneTerminal(cutoff, PRUNE_BATCH_SIZE)
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Job queue terminal prune failed: ${String(error)}`
                            )
                        )
                    )
            })
        }

        run(): Effect.Effect<void, unknown, JobQueueMaintenanceRequirements> {
            const intervalMs =
                this.options.intervalMs ?? MAINTENANCE_INTERVAL_MS
            return Effect.gen({ self: this }, function* () {
                yield* Effect.logInfo(
                    `Job queue maintenance started (intervalMs: ${String(intervalMs)})`
                )
                yield* Effect.forever(
                    this.runOnce()
                        .pipe(
                            Effect.catchCause((cause) =>
                                Cause.hasInterrupts(cause)
                                    ? Effect.failCause(
                                          cause as Cause.Cause<never>
                                      )
                                    : Effect.logWarning(
                                          `Job queue maintenance tick failed: ${String(cause)}`
                                      )
                            )
                        )
                        .pipe(Effect.andThen(Effect.sleep(intervalMs)))
                )
            })
        }
    }
}
