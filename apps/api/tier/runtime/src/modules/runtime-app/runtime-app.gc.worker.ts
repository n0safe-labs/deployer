import { hostname } from 'node:os'

import { Cause, Context, Duration, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { RuntimeAppGcRepository } from './runtime-app.gc.repository'
import { RuntimeAppGcService } from './runtime-app.gc.service'
import {
    resolveRuntimeAppGcConfig,
    type RuntimeAppGcConfig,
    type RuntimeAppGcRunRecord,
} from './runtime-app.gc.rules'

export type RuntimeAppGcWorkerRequirements =
    RuntimeAppGcRepository | RuntimeAppGcService

export type RuntimeAppGcWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
    readonly workerId?: string
}

export type RuntimeAppGcTickResult = {
    readonly ran: boolean
    readonly skipped: boolean
    readonly reason: string | null
    readonly run: RuntimeAppGcRunRecord | null
    readonly error: string | null
}

export type RuntimeAppGcWorkerShape =
    ServiceLifecycleShape<RuntimeAppGcWorkerRequirements> & {
        readonly config: RuntimeAppGcConfig
        readonly tick: (input?: {
            readonly now?: Date
        }) => Effect.Effect<
            RuntimeAppGcTickResult,
            never,
            RuntimeAppGcWorkerRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            RuntimeAppGcWorkerRequirements
        >
    }

function causeText(cause: unknown): string {
    if (Cause.isCause(cause)) {
        const squashed = Cause.squash(cause)
        if (squashed !== cause) return causeText(squashed)
    }
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'reason' in cause &&
        typeof (cause as { reason?: unknown }).reason === 'string'
    ) {
        const reason = (cause as { reason: string }).reason
        const dependency =
            'dependency' in cause &&
            typeof (cause as { dependency?: unknown }).dependency === 'string'
                ? ` (${(cause as { dependency: string }).dependency})`
                : ''
        return `${reason}${dependency}`.slice(0, 500)
    }
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    return String(cause).slice(0, 500)
}

/**
 * Background runtime-app GC lifecycle worker.
 *
 * Sleep-first, interruptible loop. Each tick claims the global CAS lease,
 * delegates a bounded scheduled run to `RuntimeAppGcService`, and always
 * releases only its own lease. A held lease skips the tick; errors are logged
 * and returned in the summary, never crashing the host loop.
 */
export class RuntimeAppGcWorker extends Context.Service<
    RuntimeAppGcWorker,
    RuntimeAppGcWorkerShape
>()('runtime/RuntimeAppGcWorker') {
    static readonly live = class RuntimeAppGcWorkerImpl implements RuntimeAppGcWorkerShape {
        readonly config: RuntimeAppGcConfig
        private readonly now: () => Date
        private readonly workerId: string

        constructor(options: RuntimeAppGcWorkerOptions = {}) {
            this.config = resolveRuntimeAppGcConfig(options.env)
            this.now = options.now ?? (() => new Date())
            this.workerId =
                options.workerId ??
                `runtime-app-gc:${hostname()}:${String(process.pid)}`
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<RuntimeAppGcWorkerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                if (!this.config.enabled) {
                    return {
                        ran: false,
                        skipped: true,
                        reason: 'disabled',
                        run: null,
                        error: null,
                    }
                }
                const repo = yield* RuntimeAppGcRepository
                const service = yield* RuntimeAppGcService
                const now = input?.now ?? this.now()
                const owner = this.workerId
                const claim = yield* Effect.result(
                    Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const result = await repo.claimLease({
                                owner,
                                now,
                                leaseMs: this.config.leaseMs,
                            })
                            signal.throwIfAborted()
                            return result
                        },
                        catch: (cause) => causeText(cause),
                    })
                )
                if (claim._tag === 'Failure') {
                    yield* Effect.logWarning(
                        `runtime-app GC lease claim failed: ${claim.failure}`
                    )
                    return {
                        ran: false,
                        skipped: false,
                        reason: null,
                        run: null,
                        error: claim.failure,
                    }
                }
                if (!claim.success) {
                    return {
                        ran: false,
                        skipped: true,
                        reason: 'gc_lease_held',
                        run: null,
                        error: null,
                    }
                }
                const body = Effect.gen({ self: this }, function* () {
                    const outcome = yield* service
                        .run({
                            now,
                            trigger: 'scheduled',
                            leaseOwner: owner,
                            leaseAlreadyAcquired: true,
                            batchLimit: this.config.batchLimit,
                            maxBatches: this.config.maxBatches,
                            eventRetentionHours:
                                this.config.eventRetentionHours,
                        })
                        .pipe(
                            Effect.map((run) => ({
                                ok: true as const,
                                run,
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
                            `runtime-app GC tick failed: ${outcome.error}`
                        )
                        return {
                            ran: false,
                            skipped: false,
                            reason: null,
                            run: null,
                            error: outcome.error,
                        }
                    }
                    return {
                        ran: true,
                        skipped: false,
                        reason: null,
                        run: outcome.run,
                        error: null,
                    }
                })
                return yield* body.pipe(
                    Effect.ensuring(
                        Effect.promise(() =>
                            repo
                                .releaseLease({ owner, now })
                                .then(() => true)
                                .catch(() => false)
                        ).pipe(Effect.asVoid)
                    )
                )
            })
        }

        run(): ReturnType<RuntimeAppGcWorkerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Runtime-app GC worker is disabled (RUNTIME_APP_GC_ENABLED=false)'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        Effect.suspend(() => this.tick()).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `runtime-app GC tick failed: ${causeText(cause)}`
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
