import { Cause, Context, Duration, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { RuntimeAppHealthProbeRepository } from './runtime-app.health-probe.repository'
import {
    RuntimeAppHealthProbeService,
    type RuntimeAppHealthProbeTickResult,
} from './runtime-app.health-probe.service'
import {
    resolveRuntimeAppHealthProbeConfig,
    type RuntimeAppHealthProbeConfig,
} from './runtime-app.health-probe.rules'

export type RuntimeAppHealthProbeWorkerRequirements =
    RuntimeAppHealthProbeService | RuntimeAppHealthProbeRepository

export type RuntimeAppHealthProbeWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
}

export type RuntimeAppHealthProbeWorkerTickResult = {
    readonly ran: boolean
    readonly skipped: boolean
    readonly reason: string | null
    readonly result: RuntimeAppHealthProbeTickResult | null
    readonly error: string | null
}

export type RuntimeAppHealthProbeWorkerShape =
    ServiceLifecycleShape<RuntimeAppHealthProbeWorkerRequirements> & {
        readonly config: RuntimeAppHealthProbeConfig
        readonly tick: (input?: {
            readonly now?: Date
        }) => Effect.Effect<
            RuntimeAppHealthProbeWorkerTickResult,
            never,
            RuntimeAppHealthProbeWorkerRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            RuntimeAppHealthProbeWorkerRequirements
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
 * Background runtime-app health auto-probe lifecycle worker. Sleep-first,
 * interruptible loop; one tick delegates a bounded sweep to the probe service.
 * Disabled config logs and runs nothing; errors are logged and returned, never
 * crashing the host loop.
 */
export class RuntimeAppHealthProbeWorker extends Context.Service<
    RuntimeAppHealthProbeWorker,
    RuntimeAppHealthProbeWorkerShape
>()('runtime/RuntimeAppHealthProbeWorker') {
    static readonly live = class RuntimeAppHealthProbeWorkerImpl implements RuntimeAppHealthProbeWorkerShape {
        readonly config: RuntimeAppHealthProbeConfig
        private readonly now: () => Date

        constructor(options: RuntimeAppHealthProbeWorkerOptions = {}) {
            this.config = resolveRuntimeAppHealthProbeConfig(options.env)
            this.now = options.now ?? (() => new Date())
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<RuntimeAppHealthProbeWorkerShape['tick']> {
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
                const service = yield* RuntimeAppHealthProbeService
                const now = input?.now ?? this.now()
                const outcome = yield* service.tick({ now }).pipe(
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
                        `runtime-app health probe tick failed: ${outcome.error}`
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

        run(): ReturnType<RuntimeAppHealthProbeWorkerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Runtime-app health probe worker is disabled (RUNTIME_APP_HEALTH_PROBE_ENABLED=false)'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        Effect.suspend(() => this.tick()).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `runtime-app health probe tick failed: ${causeText(cause)}`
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
