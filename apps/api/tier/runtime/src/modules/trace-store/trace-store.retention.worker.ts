import { Cause, Context, Duration, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import { TraceStoreRepository } from './trace-store.ports'
import {
    OTLP_TRACE_RETENTION_DAYS_ENV,
    resolveTraceRetentionDays,
} from './trace-store.rules'
import { TraceStoreService, type TracePruneResult } from './trace-store.service'

export const OTLP_TRACE_RETENTION_LEASE = 'runtime/otlp-trace-retention'
export const OTLP_TRACE_RETENTION_DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000

export type TraceRetentionWorkerConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly retentionDays: number
}

export type TraceRetentionWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
}

export type TraceRetentionWorkerTickResult = {
    readonly ran: boolean
    readonly skipped: boolean
    readonly reason: string | null
    readonly result: TracePruneResult | null
    readonly error: string | null
}

export type TraceRetentionWorkerRequirements =
    TraceStoreService | TraceStoreRepository | ControlPlaneLeaderService

export type TraceRetentionWorkerShape =
    ServiceLifecycleShape<TraceRetentionWorkerRequirements> & {
        readonly config: TraceRetentionWorkerConfig
        readonly tick: (input?: {
            readonly now?: Date
        }) => Effect.Effect<
            TraceRetentionWorkerTickResult,
            never,
            TraceRetentionWorkerRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            TraceRetentionWorkerRequirements
        >
    }

const trimmedEnv = (value: string | undefined): string | undefined => {
    if (typeof value !== 'string') return undefined
    const next = value.trim()
    return next.length > 0 ? next : undefined
}

const positiveInt = (value: string | undefined, fallback: number): number => {
    const raw = trimmedEnv(value)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

/** Env-configurable schedule/retention policy for the OTLP trace prune worker. */
export function resolveTraceRetentionWorkerConfig(
    env: Readonly<Record<string, string | undefined>> = process.env
): TraceRetentionWorkerConfig {
    const enabledRaw = trimmedEnv(env.OTLP_TRACE_RETENTION_ENABLED)
    return {
        enabled: enabledRaw?.toLowerCase() !== 'false',
        intervalMs: positiveInt(
            env.OTLP_TRACE_RETENTION_INTERVAL_MS,
            OTLP_TRACE_RETENTION_DEFAULT_INTERVAL_MS
        ),
        retentionDays: resolveTraceRetentionDays(env),
    }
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
 * Sleep-first OTLP trace retention lifecycle worker.
 *
 * Disabled config logs and runs nothing. Each tick takes the named
 * control-plane lease, calls the bounded `TraceStoreService.pruneExpired`,
 * and logs/returns failures without crashing the host loop.
 */
export class TraceRetentionWorker extends Context.Service<
    TraceRetentionWorker,
    TraceRetentionWorkerShape
>()('runtime/TraceRetentionWorker') {
    static readonly live = class TraceRetentionWorkerImpl implements TraceRetentionWorkerShape {
        readonly config: TraceRetentionWorkerConfig
        private readonly now: () => Date

        constructor(options: TraceRetentionWorkerOptions = {}) {
            this.config = resolveTraceRetentionWorkerConfig(options.env)
            this.now = options.now ?? (() => new Date())
        }

        onModuleInit(): Effect.Effect<void> {
            return Effect.void
        }

        onModuleDestroy(): Effect.Effect<void> {
            return Effect.void
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<TraceRetentionWorkerShape['tick']> {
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
                const now = input?.now ?? this.now()
                const leader = yield* ControlPlaneLeaderService
                const acquired = yield* leader
                    .tryAcquire(OTLP_TRACE_RETENTION_LEASE)
                    .pipe(
                        Effect.map((value) => ({
                            ok: true as const,
                            value,
                        })),
                        Effect.catchCause((cause) =>
                            Effect.succeed({
                                ok: false as const,
                                error: causeText(cause),
                            })
                        )
                    )
                if (!acquired.ok) {
                    yield* Effect.logWarning(
                        `OTLP trace retention lease failed: ${acquired.error}`
                    )
                    return {
                        ran: false,
                        skipped: false,
                        reason: null,
                        result: null,
                        error: acquired.error,
                    }
                }
                if (!acquired.value) {
                    return {
                        ran: false,
                        skipped: true,
                        reason: 'lease_held',
                        result: null,
                        error: null,
                    }
                }
                const service = yield* TraceStoreService
                const outcome = yield* service
                    .pruneExpired(now, this.config.retentionDays)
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
                if (!outcome.ok) {
                    yield* Effect.logWarning(
                        `OTLP trace retention tick failed: ${outcome.error}`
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
                    ran: true,
                    skipped: false,
                    reason: null,
                    result: outcome.result,
                    error: null,
                }
            })
        }

        run(): ReturnType<TraceRetentionWorkerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    `OTLP trace retention worker is disabled (${OTLP_TRACE_RETENTION_DAYS_ENV} config retained)`
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        Effect.suspend(() => this.tick()).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `OTLP trace retention tick failed: ${causeText(cause)}`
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
