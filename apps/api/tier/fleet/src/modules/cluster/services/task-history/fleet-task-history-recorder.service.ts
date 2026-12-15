import { Cause, Context, Effect, Exit } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { SwarmFleetShape } from '@deployer/swarm'

import type { FleetHistoryRepositoryShape } from '../../repositories/fleet-history.repository'

import {
    buildTaskHistoryRows,
    type TaskHistorySnapshot,
} from './task-history-mapping'

export const TASK_HISTORY_REFRESH_INTERVAL_MS = 30_000

export type FleetTaskHistoryRecorderDeps = {
    readonly fleet: Pick<SwarmFleetShape, 'listTasks' | 'listServices'>
    readonly repo: Pick<FleetHistoryRepositoryShape, 'recordTaskObservations'>
    /** Test seam; production uses the wall clock. */
    readonly now?: () => Date
    readonly intervalMs?: number
}

export type FleetTaskHistoryRecorderShape = ServiceLifecycleShape<
    DockerEngine | DatabasePort
> & {
    /** One task-state observation pass. Failures are logged, never thrown. */
    readonly observeNow: () => Effect.Effect<
        void,
        never,
        DockerEngine | DatabasePort
    >
}

/**
 * Polls the swarm task list and persists changed/new observations into
 * `docker_task_history`. The previous observation map is in-memory: a restart
 * re-observes every task once (`observed`), then diffs transitions after that.
 */
export class FleetTaskHistoryRecorder extends Context.Service<
    FleetTaskHistoryRecorder,
    FleetTaskHistoryRecorderShape
>()('fleet/FleetTaskHistoryRecorder') {
    static readonly live = class FleetTaskHistoryRecorderImpl implements FleetTaskHistoryRecorderShape {
        private previous = new Map<string, TaskHistorySnapshot>()
        private readonly now: () => Date
        private readonly intervalMs: number

        constructor(private readonly deps: FleetTaskHistoryRecorderDeps) {
            this.now = deps.now ?? (() => new Date())
            this.intervalMs =
                deps.intervalMs ?? TASK_HISTORY_REFRESH_INTERVAL_MS
        }

        observeNow(): ReturnType<FleetTaskHistoryRecorderShape['observeNow']> {
            const self = this
            return Effect.gen(function* () {
                const tasksExit = yield* Effect.exit(
                    self.deps.fleet.listTasks()
                )
                if (Exit.isFailure(tasksExit)) {
                    // Expected on a non-manager/inactive engine; do not spam warnings.
                    yield* Effect.logDebug(
                        `Task history observation skipped: ${Cause.pretty(tasksExit.cause)}`
                    )
                    return
                }

                const servicesExit = yield* Effect.exit(
                    self.deps.fleet.listServices()
                )
                if (Exit.isFailure(servicesExit)) {
                    yield* Effect.logWarning(
                        `Task history service names unavailable: ${Cause.pretty(servicesExit.cause)}`
                    )
                }
                const services = Exit.isSuccess(servicesExit)
                    ? servicesExit.value
                    : []
                const servicesById = new Map(
                    services.map((service) => [service.id, service])
                )

                const { rows, nextPrevious } = buildTaskHistoryRows(
                    tasksExit.value,
                    servicesById,
                    self.previous,
                    self.now()
                )

                if (rows.length > 0) {
                    const insertExit = yield* Effect.exit(
                        self.deps.repo.recordTaskObservations(rows)
                    )
                    if (Exit.isFailure(insertExit)) {
                        // Keep the previous map so the same transition is retried
                        // on the next poll instead of being silently lost.
                        yield* Effect.logWarning(
                            `Task history persist failed: ${Cause.pretty(insertExit.cause)}`
                        )
                        return
                    }
                }

                self.previous = nextPrevious
            }).pipe(
                Effect.catchCause((cause) =>
                    Cause.hasInterrupts(cause)
                        ? Effect.failCause(cause as Cause.Cause<never>)
                        : Effect.logWarning(
                              `Task history observation failed: ${Cause.pretty(cause)}`
                          )
                )
            )
        }

        onModuleInit(): ReturnType<
            NonNullable<FleetTaskHistoryRecorderShape['onModuleInit']>
        > {
            return this.observeNow()
        }

        run(): ReturnType<NonNullable<FleetTaskHistoryRecorderShape['run']>> {
            const self = this
            return Effect.gen(function* () {
                for (;;) {
                    yield* Effect.sleep(self.intervalMs)
                    yield* self.observeNow()
                }
            })
        }
    }
}
