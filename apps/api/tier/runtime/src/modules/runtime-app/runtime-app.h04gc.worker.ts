import { Cause, Context, Duration, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    RuntimeAppH04GcService,
    type RuntimeAppH04GcServiceRequirements,
    type RuntimeAppH04GcTickResult,
} from './runtime-app.h04gc.service'

export const RUNTIME_APP_H04_GC_DEFAULT_INTERVAL_MS = 60_000
export const RUNTIME_APP_H04_GC_MIN_INTERVAL_MS = 1_000
export const RUNTIME_APP_H04_GC_MAX_INTERVAL_MS = 3_600_000

export type RuntimeAppH04GcConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
}

function parseBoundedInt(
    raw: string | undefined,
    fallback: number,
    min: number,
    max: number
): number {
    if (typeof raw !== 'string') return fallback
    const trimmed = raw.trim()
    if (!/^\d+$/.test(trimmed)) return fallback
    const value = Number(trimmed)
    if (!Number.isSafeInteger(value) || value <= 0) return fallback
    return Math.min(max, Math.max(min, value))
}

export function resolveRuntimeAppH04GcConfig(
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeAppH04GcConfig {
    const enabledRaw = (env.RUNTIME_APP_H04_GC_ENABLED ?? '')
        .trim()
        .toLowerCase()
    return {
        enabled: enabledRaw !== 'false',
        intervalMs: parseBoundedInt(
            env.RUNTIME_APP_H04_GC_INTERVAL_MS,
            RUNTIME_APP_H04_GC_DEFAULT_INTERVAL_MS,
            RUNTIME_APP_H04_GC_MIN_INTERVAL_MS,
            RUNTIME_APP_H04_GC_MAX_INTERVAL_MS
        ),
    }
}

export type RuntimeAppH04GcWorkerRequirements =
    RuntimeAppH04GcService | RuntimeAppH04GcServiceRequirements

export type RuntimeAppH04GcWorkerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
}

export type RuntimeAppH04GcWorkerTickResult = {
    readonly ran: boolean
    readonly skipped: boolean
    readonly reason: string | null
    readonly result: RuntimeAppH04GcTickResult | null
    readonly error: string | null
}

export type RuntimeAppH04GcWorkerShape =
    ServiceLifecycleShape<RuntimeAppH04GcWorkerRequirements> & {
        readonly config: RuntimeAppH04GcConfig
        readonly tick: (input?: {
            readonly now?: Date
        }) => Effect.Effect<
            RuntimeAppH04GcWorkerTickResult,
            never,
            RuntimeAppH04GcWorkerRequirements
        >
        readonly run: () => Effect.Effect<
            void,
            never,
            RuntimeAppH04GcWorkerRequirements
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
 * Sleep-first bounded H04 expiry GC lifecycle worker. Disabled config logs
 * and runs nothing; each tick delegates to `RuntimeAppH04GcService.tick` and
 * errors are logged and returned, never crashing the host loop.
 */
export class RuntimeAppH04GcWorker extends Context.Service<
    RuntimeAppH04GcWorker,
    RuntimeAppH04GcWorkerShape
>()('runtime/RuntimeAppH04GcWorker') {
    static readonly live = class RuntimeAppH04GcWorkerImpl implements RuntimeAppH04GcWorkerShape {
        readonly config: RuntimeAppH04GcConfig
        private readonly now: () => Date

        constructor(options: RuntimeAppH04GcWorkerOptions = {}) {
            this.config = resolveRuntimeAppH04GcConfig(options.env)
            this.now = options.now ?? (() => new Date())
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<RuntimeAppH04GcWorkerShape['tick']> {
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
                const service = yield* RuntimeAppH04GcService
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
                        `runtime-app H04 GC tick failed: ${outcome.error}`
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

        run(): ReturnType<RuntimeAppH04GcWorkerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Runtime-app H04 GC worker is disabled (RUNTIME_APP_H04_GC_ENABLED=false)'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        Effect.suspend(() => this.tick()).pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `runtime-app H04 GC tick failed: ${causeText(cause)}`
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
