import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'

import { Context, Duration, Effect, Option, Schedule } from 'effect'

import type { RuntimeAppSchedulesRequirements } from './runtime-app.schedules.service'
import {
    RuntimeAppSchedulesService,
    type RunDueScheduleResult,
    type RuntimeAppSchedulesServiceShape,
} from './runtime-app.schedules.service'
import {
    RUNTIME_SCHEDULE_DISPATCH_BATCH_DEFAULT,
    RUNTIME_SCHEDULE_DISPATCH_BATCH_MAX,
    RUNTIME_SCHEDULE_DISPATCH_LEASE_DEFAULT_MS,
} from './runtime-app.g04.rules'

export const RUNTIME_APP_SCHEDULE_TICK_DEFAULT_INTERVAL_MS = 30_000
export const RUNTIME_APP_SCHEDULE_TICK_DEFAULT_BATCH_LIMIT =
    RUNTIME_SCHEDULE_DISPATCH_BATCH_DEFAULT
export const RUNTIME_APP_SCHEDULE_TICK_DEFAULT_LEASE_MS =
    RUNTIME_SCHEDULE_DISPATCH_LEASE_DEFAULT_MS
export const RUNTIME_APP_SCHEDULE_TICK_DEFAULT_EXECUTOR_TIMEOUT_MS = 10_000

export type RuntimeAppScheduleSchedulerConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly batchLimit: number
    readonly leaseMs: number
    readonly catchUp: boolean
    readonly executorTimeoutMs: number
}

function trimmed(value: string | undefined): string | undefined {
    if (typeof value !== 'string') return undefined
    const result = value.trim()
    return result.length > 0 ? result : undefined
}

function positiveInt(value: string | undefined, fallback: number): number {
    const raw = trimmed(value)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

function envValue(
    env: Readonly<Record<string, string | undefined>>,
    keys: readonly string[]
): string | undefined {
    for (const key of keys) {
        const value = trimmed(env[key])
        if (value !== undefined) return value
    }
    return undefined
}

/** Resolve scheduler env config; invalid values fall back safely. */
export function resolveRuntimeAppScheduleSchedulerConfig(
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- scheduler environment read, not a build input
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeAppScheduleSchedulerConfig {
    const enabledRaw = trimmed(env.RUNTIME_APP_SCHEDULE_TICK_ENABLED)
    const batchLimit = Math.min(
        RUNTIME_SCHEDULE_DISPATCH_BATCH_MAX,
        positiveInt(
            envValue(env, [
                'RUNTIME_APP_SCHEDULE_BATCH_LIMIT',
                'RUNTIME_APP_SCHEDULE_TICK_BATCH_LIMIT',
            ]),
            RUNTIME_APP_SCHEDULE_TICK_DEFAULT_BATCH_LIMIT
        )
    )
    return {
        enabled: enabledRaw?.toLowerCase() !== 'false',
        intervalMs: positiveInt(
            envValue(env, [
                'RUNTIME_APP_SCHEDULE_INTERVAL_MS',
                'RUNTIME_APP_SCHEDULE_TICK_INTERVAL_MS',
            ]),
            RUNTIME_APP_SCHEDULE_TICK_DEFAULT_INTERVAL_MS
        ),
        batchLimit,
        leaseMs: positiveInt(
            envValue(env, [
                'RUNTIME_APP_SCHEDULE_LEASE_MS',
                'RUNTIME_APP_SCHEDULE_TICK_LEASE_MS',
            ]),
            RUNTIME_APP_SCHEDULE_TICK_DEFAULT_LEASE_MS
        ),
        catchUp:
            envValue(env, [
                'RUNTIME_APP_SCHEDULE_CATCH_UP',
                'RUNTIME_APP_SCHEDULE_TICK_CATCH_UP',
            ])?.toLowerCase() === 'true',
        executorTimeoutMs: positiveInt(
            envValue(env, [
                'RUNTIME_APP_SCHEDULE_EXECUTOR_TIMEOUT_MS',
                'RUNTIME_APP_SCHEDULE_TICK_EXECUTOR_TIMEOUT_MS',
            ]),
            RUNTIME_APP_SCHEDULE_TICK_DEFAULT_EXECUTOR_TIMEOUT_MS
        ),
    }
}

export type RuntimeAppScheduleTickInput = {
    readonly now?: Date
    readonly nowMs?: number
    readonly leader?: boolean
    readonly nodeConfigured?: boolean
}

export type RuntimeAppScheduleTickResult = {
    readonly nowMs: number
    readonly leader: boolean
    readonly nodeConfigured: boolean
    readonly results: readonly RunDueScheduleResult[]
    readonly total: number
    readonly claimed: number
    readonly processed: number
    readonly ran: number
    readonly skipped: number
    readonly failed: number
}

export type RuntimeAppScheduleGate =
    boolean | (() => boolean | Promise<boolean>)

export type RuntimeAppScheduleSchedulerOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
    readonly workerId?: string
    readonly isLeader?: RuntimeAppScheduleGate
    readonly isNodeConfigured?: RuntimeAppScheduleGate
    readonly service?: Pick<RuntimeAppSchedulesServiceShape, 'runDueSchedules'>
}

export type RuntimeAppScheduleSchedulerShape = {
    readonly config: RuntimeAppScheduleSchedulerConfig
    readonly tick: (
        input?: RuntimeAppScheduleTickInput
    ) => Effect.Effect<
        RuntimeAppScheduleTickResult,
        never,
        RuntimeAppSchedulesRequirements
    >
    readonly run: () => Effect.Effect<
        void,
        never,
        RuntimeAppSchedulesRequirements
    >
}

function failureReason(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) return cause.message
    if (typeof cause === 'object' && cause !== null) {
        if (
            'reason' in cause &&
            typeof cause.reason === 'string' &&
            cause.reason.length > 0
        ) {
            return cause.reason
        }
        if (
            'publicMessage' in cause &&
            typeof cause.publicMessage === 'function'
        ) {
            try {
                const message: unknown = cause.publicMessage()
                if (typeof message === 'string' && message.length > 0) {
                    return message
                }
            } catch {
                // Fall through to the generic sentence below.
            }
        }
    }
    return typeof cause === 'string' && cause.length > 0
        ? cause
        : 'the schedule tick failed'
}

/**
 * Periodic due-schedule scheduler. Sleep-first loop; leader and node-configured
 * gates default to true and are driven by injected options (or env). A tick
 * failure is logged and never crashes the loop; leases are released by the
 * schedules service on every exit path.
 */
export class RuntimeAppScheduleScheduler extends Context.Service<
    RuntimeAppScheduleScheduler,
    RuntimeAppScheduleSchedulerShape
>()('runtime/RuntimeAppScheduleScheduler') {
    static readonly live = class RuntimeAppScheduleSchedulerImpl implements RuntimeAppScheduleSchedulerShape {
        readonly config: RuntimeAppScheduleSchedulerConfig
        private readonly nowFn: () => Date
        private readonly workerId: string
        private readonly isLeaderFn: RuntimeAppScheduleGate | undefined
        private readonly isNodeConfiguredFn: RuntimeAppScheduleGate | undefined
        private readonly service:
            Pick<RuntimeAppSchedulesServiceShape, 'runDueSchedules'> | undefined

        constructor(options: RuntimeAppScheduleSchedulerOptions = {}) {
            this.config = resolveRuntimeAppScheduleSchedulerConfig(options.env)
            this.nowFn = options.now ?? (() => new Date())
            this.workerId =
                options.workerId?.trim() ||
                `runtime-app-scheduler-${hostname().slice(0, 63)}-${randomUUID()}`
            this.isLeaderFn = options.isLeader
            this.isNodeConfiguredFn = options.isNodeConfigured
            this.service = options.service
        }

        private resolveGate(
            gate: RuntimeAppScheduleGate | undefined
        ): Effect.Effect<boolean> {
            if (gate === undefined) return Effect.succeed(true)
            if (typeof gate === 'boolean') return Effect.succeed(gate)
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await Boolean(await gate())
                    signal.throwIfAborted()
                    return result
                },
                catch: () => false as const,
            }).pipe(Effect.catch(() => Effect.succeed(false)))
        }

        tick(
            input: RuntimeAppScheduleTickInput = {}
        ): ReturnType<RuntimeAppScheduleSchedulerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                const now =
                    input.now ??
                    (input.nowMs !== undefined
                        ? new Date(input.nowMs)
                        : this.nowFn())
                const leader =
                    input.leader ?? (yield* this.resolveGate(this.isLeaderFn))
                const nodeConfigured =
                    input.nodeConfigured ??
                    (yield* this.resolveGate(this.isNodeConfiguredFn))
                const serviceOption = yield* Effect.serviceOption(
                    RuntimeAppSchedulesService
                )
                const service =
                    this.service ??
                    (Option.isSome(serviceOption)
                        ? serviceOption.value
                        : new RuntimeAppSchedulesService.live({
                              now: () => this.nowFn(),
                              executorTimeoutMs: this.config.executorTimeoutMs,
                          }))
                const outcome = yield* Effect.result(
                    service.runDueSchedules(now, {
                        workerId: this.workerId,
                        leaseMs: this.config.leaseMs,
                        batchLimit: this.config.batchLimit,
                        catchUp: this.config.catchUp,
                        nodeConfigured,
                        leader,
                        executorTimeoutMs: this.config.executorTimeoutMs,
                    })
                )
                if (outcome._tag === 'Failure') {
                    yield* Effect.logWarning(
                        `runtime-app schedule tick failed: ${failureReason(outcome.failure)}`
                    )
                    return {
                        nowMs: now.getTime(),
                        leader,
                        nodeConfigured,
                        results: [],
                        total: 0,
                        claimed: 0,
                        processed: 0,
                        ran: 0,
                        skipped: 0,
                        failed: 0,
                    }
                }
                const results = outcome.success
                const ran = results.filter(
                    (entry) =>
                        entry.action === 'run' || entry.action === 'replace'
                ).length
                const skipped = results.filter(
                    (entry) => entry.action === 'skip'
                ).length
                const failed = results.filter(
                    (entry) => entry.action === 'failed'
                ).length
                return {
                    nowMs: now.getTime(),
                    leader,
                    nodeConfigured,
                    results,
                    total: results.length,
                    claimed: results.length,
                    processed: results.length,
                    ran,
                    skipped,
                    failed,
                }
            })
        }

        run(): ReturnType<RuntimeAppScheduleSchedulerShape['run']> {
            if (!this.config.enabled) {
                return Effect.logInfo(
                    'Runtime app schedule scheduler is disabled (RUNTIME_APP_SCHEDULE_TICK_ENABLED=false)'
                ).pipe(Effect.asVoid)
            }
            return Effect.repeat(
                Effect.sleep(Duration.millis(this.config.intervalMs)).pipe(
                    Effect.andThen(
                        this.tick().pipe(
                            Effect.catchCause((cause) =>
                                Effect.logWarning(
                                    `runtime-app schedule tick failed: ${failureReason(cause)}`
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
