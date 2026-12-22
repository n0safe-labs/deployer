import { Context, Effect } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    isManagedRuntimeContainer,
    parseRuntimeLogLines,
    runtimeLogContainerOf,
    RUNTIME_LOG_COLLECT_INTERVAL_MS,
    RUNTIME_LOG_TAIL,
} from '../logs.parse'
import { RuntimeLogsRepositoryPort } from '../logs.ports'
import { toLogDrainRecords } from '../runtime-log-drain.mapping'
import { RuntimeLogDrainSink } from '../runtime-log-drain.sink'

import { RuntimeLogRetention } from './runtime-log-retention.service'

const INITIAL_LOOKBACK_MS = 10 * 60 * 1000
/** Docker `since` has second precision; a two-second overlap is deduplicated by fingerprint. */
const OVERLAP_MS = 2_000

export type RuntimeLogCollectionResult = {
    /** Managed replicas the tick looked at. */
    containers: number
    /** Lines the store accepted (a replayed line is not counted). */
    stored: number
    /** Lines parsed from the engine reads. */
    parsed: number
}

export type RuntimeLogCollectorRequirements =
    | RuntimeLogsRepositoryPort
    | RuntimeLogRetention
    | RuntimeLogDrainSink
    | DockerEngine

export type RuntimeLogCollectorShape =
    ServiceLifecycleShape<RuntimeLogCollectorRequirements> & {
        readonly collectOnce: () => Effect.Effect<
            RuntimeLogCollectionResult,
            never,
            RuntimeLogCollectorRequirements
        >
    }

export type RuntimeLogCollectorOptions = {
    readonly now?: () => number
    readonly intervalMs?: number
    /**
     * Real node identity resolver (the runtime mesh holder's learned node id). Absent or
     * blank stores NULL on the line rather than fabricating an id.
     */
    readonly nodeId?: () => string | null | undefined
}

/**
 * The periodic per-replica log collector.
 *
 * One tick lists the running managed containers, resumes each one from its last
 * stored timestamp (or a bounded lookback on a fresh install), reads stdout and
 * stderr separately, parses the engine's timestamps, inserts the bounded batch and
 * prunes the rolling window. A failed read of one container is logged and skipped;
 * it must never stop the others or the tick.
 */
export class RuntimeLogsCollector extends Context.Service<
    RuntimeLogsCollector,
    RuntimeLogCollectorShape
>()('runtime/RuntimeLogsCollector') {
    static readonly live = class RuntimeLogsCollectorImpl implements RuntimeLogCollectorShape {
        private readonly cursors = new Map<string, Date>()

        constructor(
            private readonly options: RuntimeLogCollectorOptions = {}
        ) {}

        onModuleInit(): Effect.Effect<void> {
            this.cursors.clear()
            return Effect.void
        }

        onModuleDestroy(): Effect.Effect<void> {
            this.cursors.clear()
            return Effect.void
        }

        run(): Effect.Effect<void, unknown, RuntimeLogCollectorRequirements> {
            return Effect.forever(
                this.collectOnce()
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Runtime log collection failed: ${String(cause)}`
                            )
                        )
                    )
                    .pipe(
                        Effect.andThen(
                            Effect.sleep(
                                this.options.intervalMs ??
                                    RUNTIME_LOG_COLLECT_INTERVAL_MS
                            )
                        )
                    )
            )
        }

        collectOnce(): ReturnType<RuntimeLogCollectorShape['collectOnce']> {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const repository = yield* RuntimeLogsRepositoryPort
                const drainSink = yield* RuntimeLogDrainSink
                const retentionService = yield* RuntimeLogRetention
                const retention = yield* retentionService.effective()
                const nowMs = this.options.now?.() ?? Date.now()
                const now = new Date(nowMs)
                const nodeId = this.options.nodeId?.()?.trim() ?? ''
                const lineNodeId = nodeId === '' ? null : nodeId

                const containers = yield* docker.containers
                    .list({ all: false })
                    .pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Runtime logs could not list containers: ${String(error)}`
                            ).pipe(Effect.as([]))
                        )
                    )
                const managed = containers.filter(isManagedRuntimeContainer)
                if (managed.length === 0) {
                    yield* Effect.promise(() =>
                        repository.prune(now, retention)
                    )
                    return { containers: 0, stored: 0, parsed: 0 }
                }

                if (this.cursors.size === 0) {
                    const latest = yield* Effect.promise(() =>
                        repository.latestByContainer(
                            managed.map((container) => container.Id)
                        )
                    )
                    for (const container of managed) {
                        this.cursors.set(
                            container.Id,
                            latest.get(container.Id) ??
                                new Date(nowMs - INITIAL_LOOKBACK_MS)
                        )
                    }
                }

                const batches = yield* Effect.all(
                    managed.map((container) =>
                        this.collectContainer(
                            docker,
                            container,
                            now,
                            lineNodeId
                        )
                    ),
                    { concurrency: 4 }
                )
                const lines = batches.flat()
                const inserted = yield* Effect.promise(() =>
                    repository.insertLogsNew(lines)
                )
                if (inserted.length > 0) {
                    yield* Effect.sync(() => {
                        drainSink.record(toLogDrainRecords(inserted))
                    }).pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Runtime log drain sink failed: ${String(cause)}`
                            )
                        )
                    )
                }
                yield* Effect.promise(() => repository.prune(now, retention))
                for (const container of managed) {
                    this.cursors.set(container.Id, new Date(nowMs - OVERLAP_MS))
                }
                return {
                    containers: managed.length,
                    stored: inserted.length,
                    parsed: lines.length,
                }
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Runtime log collection could not complete: ${String(cause)}`
                    ).pipe(Effect.as({ containers: 0, stored: 0, parsed: 0 }))
                )
            )
        }

        private collectContainer(
            docker: DockerEngineShape,
            container: {
                readonly Id: string
                readonly Names?: readonly string[] | undefined
                readonly Labels?: Readonly<Record<string, string>> | undefined
            },
            now: Date,
            nodeId: string | null
        ): Effect.Effect<ReturnType<typeof parseRuntimeLogLines>> {
            return Effect.gen({ self: this }, function* () {
                const since = this.cursors.get(container.Id) ?? now
                const description = runtimeLogContainerOf(container)
                const read = (stream: 'stdout' | 'stderr') =>
                    docker.logs
                        .read(container.Id, {
                            stdout: stream === 'stdout',
                            stderr: stream === 'stderr',
                            tail: RUNTIME_LOG_TAIL,
                            since: Math.max(
                                0,
                                Math.floor(since.getTime() / 1000)
                            ),
                            timestamps: true,
                        })
                        .pipe(
                            Effect.catch((error) =>
                                Effect.logWarning(
                                    `Runtime logs could not read ${stream} of ${description.name}: ${String(error)}`
                                ).pipe(Effect.as(''))
                            )
                        )

                const [stdout, stderr] = yield* Effect.all(
                    [read('stdout'), read('stderr')] as const,
                    { concurrency: 'unbounded' }
                )
                return [
                    ...parseRuntimeLogLines({
                        text: stdout,
                        container: description,
                        stream: 'stdout',
                        now,
                        nodeId,
                    }),
                    ...parseRuntimeLogLines({
                        text: stderr,
                        container: description,
                        stream: 'stderr',
                        now,
                        nodeId,
                    }),
                ]
            })
        }
    }
}

/** The window the screen may report; imported here so the collector and read side agree. */
export { RUNTIME_LOG_RETENTION_DAYS } from '../logs.parse'
