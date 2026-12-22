import { Cause, Context, Duration, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    SloRollbackService,
    type SloRollbackServiceRequirements,
} from './slo-rollback.service'
import { resolveSloRollbackWorkerConfig } from './slo-rollback.rules'

export type SloRollbackWorkerRequirements =
    SloRollbackService | SloRollbackServiceRequirements

export type SloRollbackWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
}

export type SloRollbackWorkerTickResult = {
    readonly ran: boolean
    readonly skipped: boolean
    readonly reason: string | null
    readonly evaluated: number
    readonly failures: number
    readonly error: string | null
}

export type SloRollbackWorkerShape =
    ServiceLifecycleShape<SloRollbackWorkerRequirements> & {
        readonly config: ReturnType<typeof resolveSloRollbackWorkerConfig>
        readonly tick: () => Effect.Effect<
            SloRollbackWorkerTickResult,
            never,
            SloRollbackWorkerRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            SloRollbackWorkerRequirements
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
 * Sleep-first lifecycle worker for automatic SLO burn-rate evaluation.
 *
 * Each tick asks the service to evaluate enabled policies (which persists every
 * outcome and executes at most one rollback per deployment). Per-policy
 * failures are collected by the service; unexpected tick errors are logged and
 * returned, never crashing the host loop.
 */
export class SloRollbackWorker extends Context.Service<
    SloRollbackWorker,
    SloRollbackWorkerShape
>()('runtime/SloRollbackWorker') {
    static readonly live = class SloRollbackWorkerImpl implements SloRollbackWorkerShape {
        readonly config: ReturnType<typeof resolveSloRollbackWorkerConfig>

        constructor(options: SloRollbackWorkerOptions = {}) {
            this.config = resolveSloRollbackWorkerConfig(options.env)
        }

        tick(): ReturnType<SloRollbackWorkerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                if (!this.config.enabled) {
                    return {
                        ran: false,
                        skipped: true,
                        reason: 'disabled',
                        evaluated: 0,
                        failures: 0,
                        error: null,
                    }
                }
                const service = yield* SloRollbackService
                const outcome = yield* service
                    .evaluateEnabled({ limit: this.config.limit })
                    .pipe(Effect.result)
                if (outcome._tag === 'Failure') {
                    const error = causeText(outcome.failure)
                    yield* Effect.logWarning(
                        `SLO rollback worker tick failed: ${error}`
                    )
                    return {
                        ran: false,
                        skipped: false,
                        reason: null,
                        evaluated: 0,
                        failures: 0,
                        error,
                    }
                }
                return {
                    ran: true,
                    skipped: false,
                    reason: null,
                    evaluated: outcome.success.evaluated,
                    failures: outcome.success.failures.length,
                    error: null,
                }
            })
        }

        run(): ReturnType<SloRollbackWorkerShape['run']> {
            return Effect.gen({ self: this }, function* () {
                if (!this.config.enabled) {
                    yield* Effect.logInfo(
                        'SLO rollback worker is disabled (OBSERVABILITY_SLO_ROLLBACK_ENABLED=false)'
                    )
                    return
                }
                yield* Effect.repeat(
                    Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                        Effect.andThen(
                            this.tick().pipe(
                                Effect.catchCause((cause) =>
                                    Effect.logWarning(
                                        `SLO rollback worker tick failed: ${causeText(cause)}`
                                    )
                                )
                            )
                        )
                    ),
                    Schedule.forever
                )
            })
        }
    }
}
