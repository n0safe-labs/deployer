import { Cause, Context, Duration, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    RuntimeCollectorsService,
    type CollectorTickOutcome,
    type RuntimeCollectorsServiceRequirements,
} from './collectors.service'
import {
    RUNTIME_COLLECTOR_IDS,
    resolveRuntimeCollectorsConfig,
    type RuntimeCollectorId,
} from './collectors.rules'

export type RuntimeMetricCollectorsWorkerRequirements =
    RuntimeCollectorsService | RuntimeCollectorsServiceRequirements

export type RuntimeMetricCollectorsWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
    readonly workerId?: string
}

export type RuntimeMetricCollectorsWorkerCollectorResult = {
    readonly collectorId: RuntimeCollectorId
    readonly ok: boolean
    readonly outcome: CollectorTickOutcome | null
    readonly error: string | null
}

export type RuntimeMetricCollectorsWorkerTickResult = {
    readonly ran: boolean
    readonly skipped: boolean
    readonly reason: string | null
    readonly results: readonly RuntimeMetricCollectorsWorkerCollectorResult[]
    readonly error: string | null
}

export type RuntimeMetricCollectorsWorkerShape =
    ServiceLifecycleShape<RuntimeMetricCollectorsWorkerRequirements> & {
        readonly config: ReturnType<typeof resolveRuntimeCollectorsConfig>
        readonly tick: (input?: {
            readonly now?: Date
        }) => Effect.Effect<
            RuntimeMetricCollectorsWorkerTickResult,
            never,
            RuntimeMetricCollectorsWorkerRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            RuntimeMetricCollectorsWorkerRequirements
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
 * Sleep-first lifecycle worker for the Kubernetes/Nomad log and metric
 * collectors. Each tick visits the four collectors sequentially (bounded, no
 * polling loop inside a tick); per-collector failures are logged and returned,
 * never crashing the host loop.
 */
export class RuntimeMetricCollectorsWorker extends Context.Service<
    RuntimeMetricCollectorsWorker,
    RuntimeMetricCollectorsWorkerShape
>()('runtime/RuntimeMetricCollectorsWorker') {
    static readonly live = class RuntimeMetricCollectorsWorkerImpl implements RuntimeMetricCollectorsWorkerShape {
        readonly config: ReturnType<typeof resolveRuntimeCollectorsConfig>
        private readonly now: () => Date
        private readonly workerId: string

        constructor(options: RuntimeMetricCollectorsWorkerOptions = {}) {
            this.config = resolveRuntimeCollectorsConfig(options.env)
            this.now = options.now ?? (() => new Date())
            this.workerId =
                options.workerId ?? `runtime-collectors:${String(process.pid)}`
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<RuntimeMetricCollectorsWorkerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                if (!this.config.enabled) {
                    return {
                        ran: false,
                        skipped: true,
                        reason: 'disabled',
                        results: [],
                        error: null,
                    }
                }
                const service = yield* RuntimeCollectorsService
                const now = input?.now ?? this.now()
                const results: RuntimeMetricCollectorsWorkerCollectorResult[] =
                    []
                for (const collectorId of RUNTIME_COLLECTOR_IDS) {
                    const outcome = yield* service
                        .tick(collectorId, {
                            at: now,
                            leaseOwner: `${this.workerId}:${collectorId}`,
                        })
                        .pipe(Effect.result)
                    if (outcome._tag === 'Failure') {
                        const error = causeText(outcome.failure)
                        yield* Effect.logWarning(
                            `runtime collector ${collectorId} tick failed: ${error}`
                        )
                        results.push({
                            collectorId,
                            ok: false,
                            outcome: null,
                            error,
                        })
                        continue
                    }
                    results.push({
                        collectorId,
                        ok: true,
                        outcome: outcome.success,
                        error: null,
                    })
                }
                const errors = results
                    .filter((entry) => entry.error !== null)
                    .map((entry) => `${entry.collectorId}: ${entry.error}`)
                const anyRan = results.some(
                    (entry) =>
                        entry.ok &&
                        entry.outcome !== null &&
                        entry.outcome.status !== 'skipped'
                )
                const allSkipped =
                    results.length > 0 &&
                    results.every(
                        (entry) =>
                            entry.ok &&
                            entry.outcome !== null &&
                            entry.outcome.skipped
                    )
                return {
                    ran: anyRan,
                    skipped: allSkipped,
                    reason: allSkipped ? 'collector_lease_conflict' : null,
                    results,
                    error:
                        errors.length > 0
                            ? errors.join('; ').slice(0, 500)
                            : null,
                }
            })
        }

        run(): ReturnType<RuntimeMetricCollectorsWorkerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Runtime metric collectors worker is disabled (RUNTIME_COLLECTORS_ENABLED=false)'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        Effect.suspend(() => this.tick()).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `runtime collectors tick failed: ${causeText(cause)}`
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
