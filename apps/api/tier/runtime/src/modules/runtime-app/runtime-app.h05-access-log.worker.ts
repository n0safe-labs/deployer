import { Cause, Context, Duration, Effect, Schedule, Stream } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { AccessLogSource } from '@deployer/runtime-app-contracts/modules/access-log/index'

import { RuntimeAccessLogAdapters } from './runtime-app.h05-access-log.adapters'
import { RuntimeAccessLogRepository } from './runtime-app.h05-access-log.repository'
import {
    RUNTIME_ACCESS_LOG_SOURCES,
    resolveRuntimeAccessLogCollectorConfig,
    type RuntimeAccessLogCollectorConfig,
} from './runtime-app.h05-access-log.rules'
import {
    RuntimeAccessLogService,
    type RuntimeAccessLogSourceCollectResult,
} from './runtime-app.h05-access-log.service'

export type RuntimeAccessLogCollectorWorkerRequirements =
    | RuntimeAccessLogService
    | RuntimeAccessLogAdapters
    | RuntimeAccessLogRepository

export type RuntimeAccessLogCollectorWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
    readonly workerId?: string
    readonly ticks?: Stream.Stream<unknown>
}

export type RuntimeAccessLogCollectorTickResult = {
    readonly ran: boolean
    readonly skipped: boolean
    readonly reason: string | null
    readonly results: readonly RuntimeAccessLogSourceCollectResult[]
    readonly errors: readonly string[]
    readonly error: string | null
}

export type RuntimeAccessLogCollectorWorkerShape =
    ServiceLifecycleShape<RuntimeAccessLogCollectorWorkerRequirements> & {
        readonly config: RuntimeAccessLogCollectorConfig
        readonly tick: (input?: {
            readonly now?: Date
        }) => Effect.Effect<
            RuntimeAccessLogCollectorTickResult,
            never,
            RuntimeAccessLogCollectorWorkerRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            RuntimeAccessLogCollectorWorkerRequirements
        >
    }

function causeText(cause: unknown): string {
    if (Cause.isCause(cause)) {
        const squashed = Cause.squash(cause)
        if (squashed !== cause) return causeText(squashed)
    }
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    return String(cause).slice(0, 500)
}

/**
 * Sleep-first access-log multi-source collector worker. One tick visits every
 * enabled source through the service (which claims its lease, persists, updates
 * the run ledger, and reports refusals honestly). Per-source errors are caught.
 */
export class RuntimeAccessLogCollectorWorker extends Context.Service<
    RuntimeAccessLogCollectorWorker,
    RuntimeAccessLogCollectorWorkerShape
>()('runtime/RuntimeAccessLogCollectorWorker') {
    static readonly live = class RuntimeAccessLogCollectorWorkerImpl implements RuntimeAccessLogCollectorWorkerShape {
        readonly config: RuntimeAccessLogCollectorConfig
        private readonly now: () => Date
        private readonly workerId: string
        private readonly ticks: Stream.Stream<unknown> | null

        constructor(options: RuntimeAccessLogCollectorWorkerOptions = {}) {
            this.config = resolveRuntimeAccessLogCollectorConfig(options.env)
            this.now = options.now ?? (() => new Date())
            this.workerId =
                options.workerId ?? `access-log:${String(process.pid)}`
            this.ticks = options.ticks ?? null
        }

        onModuleInit(): Effect.Effect<void> {
            return Effect.void
        }

        onModuleDestroy(): Effect.Effect<void> {
            return Effect.void
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<RuntimeAccessLogCollectorWorkerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                if (!this.config.enabled) {
                    return {
                        ran: false,
                        skipped: true,
                        reason: 'disabled',
                        results: [],
                        errors: [],
                        error: null,
                    }
                }
                const service = yield* RuntimeAccessLogService
                const now = input?.now ?? this.now()
                const results: RuntimeAccessLogSourceCollectResult[] = []
                const errors: string[] = []
                for (const source of RUNTIME_ACCESS_LOG_SOURCES) {
                    if (!this.config.sourcesEnabled[source]) continue
                    const outcome = yield* service
                        .collectSource(source as AccessLogSource, {
                            now,
                            config: this.config,
                            leaseOwner: this.workerId,
                        })
                        .pipe(
                            Effect.map((result) => ({
                                ok: true as const,
                                result,
                            })),
                            Effect.catchCause((cause) =>
                                Effect.succeed({
                                    ok: false as const,
                                    error: causeText(cause),
                                })
                            )
                        )
                    if (outcome.ok) {
                        results.push(outcome.result)
                        if (outcome.result.error !== null) {
                            errors.push(`${source}: ${outcome.result.error}`)
                        }
                    } else {
                        errors.push(`${source}: ${outcome.error}`)
                        yield* Effect.logWarning(
                            `Access-log collector ${source} failed: ${outcome.error}`
                        )
                    }
                }
                return {
                    ran: true,
                    skipped: false,
                    reason: null,
                    results,
                    errors,
                    error: errors.length > 0 ? errors.join('; ') : null,
                }
            })
        }

        run(): ReturnType<RuntimeAccessLogCollectorWorkerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Access-log collector worker is disabled (RUNTIME_ACCESS_LOG_COLLECTOR_ENABLED=false)'
                ).pipe(Effect.asVoid)
            }
            if (this.ticks !== null) {
                return Stream.runForEach(this.ticks, () =>
                    Effect.suspend(() => this.tick()).pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Access-log collector tick failed: ${causeText(cause)}`
                            )
                        )
                    )
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        Effect.suspend(() => this.tick()).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `Access-log collector tick failed: ${causeText(cause)}`
                                )
                            )
                        )
                    )
                ),
                Schedule.forever
            ).pipe(Effect.asVoid)
        }
    }
}
