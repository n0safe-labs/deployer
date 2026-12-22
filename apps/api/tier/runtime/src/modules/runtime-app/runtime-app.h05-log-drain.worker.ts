import { Cause, Context, Duration, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { RuntimeAppLogDrainRepository } from './runtime-app.h05-log-drain.repository'
import {
    resolveRuntimeAppLogDrainConfig,
    type RuntimeAppLogDrainConfig,
    type RuntimeAppLogDrainRunResult,
} from './runtime-app.h05-log-drain.rules'
import { RuntimeAppLogDrainService } from './runtime-app.h05-log-drain.service'

export type RuntimeAppLogDrainWorkerRequirements =
    RuntimeAppLogDrainRepository | RuntimeAppLogDrainService

export type RuntimeAppLogDrainWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
    readonly workerId?: string
}

export type RuntimeAppLogDrainTickResult = {
    readonly ran: boolean
    readonly skipped: boolean
    readonly reason: string | null
    readonly result: RuntimeAppLogDrainRunResult | null
    readonly error: string | null
}

export type RuntimeAppLogDrainWorkerShape =
    ServiceLifecycleShape<RuntimeAppLogDrainWorkerRequirements> & {
        readonly config: RuntimeAppLogDrainConfig
        readonly tick: (input?: {
            readonly now?: Date
        }) => Effect.Effect<
            RuntimeAppLogDrainTickResult,
            never,
            RuntimeAppLogDrainWorkerRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            RuntimeAppLogDrainWorkerRequirements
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
 * Sleep-first app-log emit drain lifecycle worker. Disabled config runs
 * nothing; each tick is one bounded service pass and errors never crash the
 * host loop.
 */
export class RuntimeAppLogDrainWorker extends Context.Service<
    RuntimeAppLogDrainWorker,
    RuntimeAppLogDrainWorkerShape
>()('runtime/RuntimeAppLogDrainWorker') {
    static readonly live = class RuntimeAppLogDrainWorkerImpl implements RuntimeAppLogDrainWorkerShape {
        readonly config: RuntimeAppLogDrainConfig
        private readonly now: () => Date
        private readonly workerId: string

        constructor(options: RuntimeAppLogDrainWorkerOptions = {}) {
            this.config = resolveRuntimeAppLogDrainConfig(options.env)
            this.now = options.now ?? (() => new Date())
            this.workerId =
                options.workerId ?? `app-log-drain:${String(process.pid)}`
        }

        onModuleInit(): Effect.Effect<void> {
            return Effect.void
        }

        onModuleDestroy(): Effect.Effect<void> {
            return Effect.void
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<RuntimeAppLogDrainWorkerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                if (!this.config.enabled) {
                    return {
                        ran: false,
                        skipped: true,
                        reason: 'disabled',
                        result: null,
                        error: null,
                    }
                }
                const service = yield* RuntimeAppLogDrainService
                const now = input?.now ?? this.now()
                const outcome = yield* service
                    .runOnce({
                        now,
                        source: this.config.source,
                        batchSize: this.config.batchSize,
                        leaseMs: this.config.leaseMs,
                        owner: this.workerId,
                    })
                    .pipe(
                        Effect.map((result) => ({ ok: true as const, result })),
                        Effect.catchCause((cause) =>
                            Effect.succeed({
                                ok: false as const,
                                error: causeText(cause),
                            })
                        )
                    )
                if (!outcome.ok) {
                    yield* Effect.logWarning(
                        `runtime-app log drain tick failed: ${outcome.error}`
                    )
                    return {
                        ran: false,
                        skipped: false,
                        reason: null,
                        result: null,
                        error: outcome.error,
                    }
                }
                return {
                    ran:
                        outcome.result.status !== 'skipped' ||
                        outcome.result.reason !== 'lease_held',
                    skipped: outcome.result.status === 'skipped',
                    reason: outcome.result.reason,
                    result: outcome.result,
                    error: outcome.result.error,
                }
            })
        }

        run(): ReturnType<RuntimeAppLogDrainWorkerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Runtime-app log drain worker is disabled (RUNTIME_APP_LOG_DRAIN_ENABLED=false)'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        Effect.suspend(() => this.tick()).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `runtime-app log drain tick failed: ${causeText(cause)}`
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
