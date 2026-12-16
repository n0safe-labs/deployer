import { Cause, Context, Effect, Exit, Stream } from 'effect'

import { DockerEngine, type DockerEvent } from '@deployer/docker'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { SwarmFleetShape } from '@deployer/swarm'

import {
    buildTaskHistoryEventRow,
    buildTaskHistoryRows,
    dockerEventTimeSeconds,
    type TaskHistorySnapshot,
} from './task-history-mapping'

import type { FleetHistoryRepositoryShape } from '../../repositories/fleet-history.repository'

export const TASK_HISTORY_REFRESH_INTERVAL_MS = 30_000
/** Wait before reopening the Docker event stream after it ends or fails. */
export const TASK_HISTORY_RECONNECT_MS = 5_000

export type FleetTaskHistoryRecorderDeps = {
    readonly fleet: Pick<SwarmFleetShape, 'listTasks' | 'listServices'>
    readonly repo: Pick<FleetHistoryRepositoryShape, 'recordTaskObservations'>
    /** Test seam; production uses the wall clock. */
    readonly now?: () => Date
    readonly intervalMs?: number
    readonly reconnectMs?: number
}

export type FleetTaskHistoryRecorderShape = ServiceLifecycleShape<
    DockerEngine | DatabasePort
> & {
    /** One reconciling task-state snapshot pass. Failures are logged, never thrown. */
    readonly observeNow: () => Effect.Effect<
        void,
        never,
        DockerEngine | DatabasePort
    >
    /** One Docker event-stream connection pass. Failures are logged, never thrown. */
    readonly observeEventStream: () => Effect.Effect<
        void,
        never,
        DockerEngine | DatabasePort
    >
}

/**
 * Records swarm task observations into `docker_task_history`.
 *
 * ── THE EVENT STREAM IS THE PRIMARY CAPTURE ─────────────────────────────────
 * A transient task can be created and die between two 30-second polls. Docker container
 * events carry the swarm task labels (`com.docker.swarm.task.id`, service, slot, node and
 * image), so each event is mapped to a persisted row with the state transition and the
 * previous state tracked in memory. A reconciling `listTasks` snapshot runs at module start
 * and every 30 seconds as a fallback for events missed while disconnected. Both writers use
 * a fingerprint unique index and `onConflictDoNothing`, so a reconnect replay is a no-op.
 *
 * The in-memory previous map is only updated after a successful write: a failed insert keeps
 * the last state so the next observation retries the transition instead of losing it.
 */
export class FleetTaskHistoryRecorder extends Context.Service<
    FleetTaskHistoryRecorder,
    FleetTaskHistoryRecorderShape
>()('fleet/FleetTaskHistoryRecorder') {
    static readonly live = class FleetTaskHistoryRecorderImpl implements FleetTaskHistoryRecorderShape {
        private previous = new Map<string, TaskHistorySnapshot>()
        private eventCursorSeconds: number | null = null
        private readonly now: () => Date
        private readonly intervalMs: number
        private readonly reconnectMs: number

        constructor(private readonly deps: FleetTaskHistoryRecorderDeps) {
            this.now = deps.now ?? (() => new Date())
            this.intervalMs =
                deps.intervalMs ?? TASK_HISTORY_REFRESH_INTERVAL_MS
            this.reconnectMs = deps.reconnectMs ?? TASK_HISTORY_RECONNECT_MS
        }

        observeNow(): ReturnType<FleetTaskHistoryRecorderShape['observeNow']> {
            return Effect.gen({ self: this }, function* () {
                const tasksExit = yield* Effect.exit(
                    this.deps.fleet.listTasks()
                )
                if (Exit.isFailure(tasksExit)) {
                    // Expected on a non-manager/inactive engine; do not spam warnings.
                    yield* Effect.logDebug(
                        `Task history observation skipped: ${Cause.pretty(tasksExit.cause)}`
                    )
                    return
                }

                const servicesExit = yield* Effect.exit(
                    this.deps.fleet.listServices()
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
                    this.previous,
                    this.now()
                )

                if (rows.length > 0) {
                    const insertExit = yield* Effect.exit(
                        this.deps.repo.recordTaskObservations(rows)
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

                this.previous = nextPrevious
            }).pipe(
                Effect.catchCause((cause) =>
                    Cause.hasInterrupts(cause)
                        ? Effect.failCause(cause)
                        : Effect.logWarning(
                              `Task history observation failed: ${Cause.pretty(cause)}`
                          )
                )
            )
        }

        private recordEvent(
            event: DockerEvent,
            servicesById: ReadonlyMap<string, { readonly name?: string }>
        ): Effect.Effect<void, never, DatabasePort> {
            return Effect.gen({ self: this }, function* () {
                const observed = buildTaskHistoryEventRow({
                    event,
                    servicesById,
                    previousByTaskId: this.previous,
                    now: this.now(),
                })
                if (observed.row === null) return
                const insertExit = yield* Effect.exit(
                    this.deps.repo.recordTaskObservations([observed.row])
                )
                if (Exit.isFailure(insertExit)) {
                    yield* Effect.logWarning(
                        `Task history event persist failed: ${Cause.pretty(insertExit.cause)}`
                    )
                    return
                }
                this.previous = observed.nextPrevious
                const eventSeconds = dockerEventTimeSeconds(event)
                if (eventSeconds !== null) {
                    this.eventCursorSeconds = Math.max(
                        this.eventCursorSeconds ?? 0,
                        Math.floor(eventSeconds)
                    )
                }
            })
        }

        observeEventStream(): ReturnType<
            FleetTaskHistoryRecorderShape['observeEventStream']
        > {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const servicesExit = yield* Effect.exit(
                    this.deps.fleet.listServices()
                )
                if (Exit.isFailure(servicesExit)) {
                    yield* Effect.logDebug(
                        `Task history event service names unavailable: ${Cause.pretty(servicesExit.cause)}`
                    )
                }
                const servicesById = new Map(
                    (Exit.isSuccess(servicesExit)
                        ? servicesExit.value
                        : []
                    ).map((service) => [service.id, service])
                )
                const nowSeconds = Math.floor(this.now().getTime() / 1000)
                const since = this.eventCursorSeconds ?? nowSeconds
                this.eventCursorSeconds = since

                yield* docker.events
                    .stream({
                        filters: { type: ['container', 'task', 'service'] },
                        since,
                    })
                    .pipe(
                        Stream.runForEach((event) =>
                            this.recordEvent(event, servicesById)
                        )
                    )
            }).pipe(
                Effect.catchCause((cause) =>
                    Cause.hasInterrupts(cause)
                        ? Effect.failCause(cause as Cause.Cause<never>)
                        : Effect.logWarning(
                              `Task history event stream ended: ${Cause.pretty(cause)}`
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
            return Effect.gen({ self: this }, function* () {
                const reconcile = Effect.forever(
                    Effect.sleep(this.intervalMs).pipe(
                        Effect.andThen(this.observeNow())
                    )
                )
                const events = Effect.forever(
                    this.observeEventStream().pipe(
                        Effect.andThen(Effect.sleep(this.reconnectMs))
                    )
                )
                yield* Effect.all([reconcile, events], {
                    concurrency: 'unbounded',
                })
            })
        }
    }
}
