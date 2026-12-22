import { hostname } from 'node:os'

import { Cause, Context, Duration, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { resolveMetricHistoryConfig } from './metrics-history/metric-history.model'
import {
    MetricHistoryService,
    type MetricHistoryTickResult,
} from './metrics-history/metric-history.service'

export type MetricHistoryWorkerRequirements = MetricHistoryService

export type MetricHistoryWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
    readonly workerId?: string
}

export type MetricHistoryWorkerTickResult = {
    readonly ran: boolean
    readonly skipped: boolean
    readonly reason: string | null
    readonly result: MetricHistoryTickResult | null
    readonly error: string | null
}

export type MetricHistoryWorkerShape =
    ServiceLifecycleShape<MetricHistoryWorkerRequirements> & {
        readonly config: ReturnType<typeof resolveMetricHistoryConfig>
        readonly tick: (input?: {
            readonly now?: Date
        }) => Effect.Effect<
            MetricHistoryWorkerTickResult,
            never,
            MetricHistoryWorkerRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            MetricHistoryWorkerRequirements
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
 * Sleep-first scheduled metric-history lifecycle worker.
 *
 * Disabled config logs and runs nothing. Each tick delegates one lease-guarded,
 * ledger-recorded `MetricHistoryService.tick`; errors are logged and returned,
 * never crashing the host loop.
 */
export class MetricHistoryWorker extends Context.Service<
    MetricHistoryWorker,
    MetricHistoryWorkerShape
>()('runtime/MetricHistoryWorker') {
    static readonly live = class MetricHistoryWorkerImpl implements MetricHistoryWorkerShape {
        readonly config: ReturnType<typeof resolveMetricHistoryConfig>
        private readonly now: () => Date

        constructor(options: MetricHistoryWorkerOptions = {}) {
            this.config = resolveMetricHistoryConfig(options.env)
            this.now = options.now ?? (() => new Date())
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<MetricHistoryWorkerShape['tick']> {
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
                const service = yield* MetricHistoryService
                const now = input?.now ?? this.now()
                const outcome = yield* service.tick(now).pipe(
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
                        `metric history tick failed: ${outcome.error}`
                    )
                    return {
                        ran: false,
                        skipped: false,
                        reason: null,
                        result: null,
                        error: outcome.error,
                    }
                }
                if (outcome.result.status === 'skipped') {
                    return {
                        ran: false,
                        skipped: true,
                        reason:
                            outcome.result.reason ??
                            'metric_history_lease_held',
                        result: outcome.result,
                        error: null,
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

        run(): ReturnType<MetricHistoryWorkerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Metric history worker is disabled (OBSERVABILITY_METRIC_HISTORY_ENABLED=false)'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        Effect.suspend(() => this.tick()).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `metric history tick failed: ${causeText(cause)}`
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

/** Default worker id suffix helper for deterministic wiring. */
export function defaultMetricHistoryWorkerId(): string {
    return `metric-history-worker:${hostname()}:${String(process.pid)}`
}
