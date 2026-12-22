import { Context, Effect, Option } from 'effect'

import type { LogDrainFlushResult } from '@deployer/runtime-contracts'

import { RuntimeAppLogDrainRepository } from './runtime-app.h05-log-drain.repository'
import {
    RUNTIME_APP_LOG_DRAIN_DEFAULT_BATCH_SIZE,
    RUNTIME_APP_LOG_DRAIN_DEFAULT_LEASE_MS,
    cursorOfRow,
    logDrainRefusalResult,
    toAppLogDrainRecord,
} from './runtime-app.h05-log-drain.rules'

import type { RuntimeAppLogDrainRunInsert } from './runtime-app.h05-log-drain.repository'
import type {
    RuntimeAppLogDrainCursor,
    RuntimeAppLogDrainRunResult,
    RuntimeAppLogDrainRunStatus,
    RuntimeAppLogDrainSourceRow,
} from './runtime-app.h05-log-drain.rules'
import type { LogDrainRecord } from '../deployment/log-drains/log-drain/log-drain.types'

export type RuntimeAppLogDrainPortShape = {
    /** False when the production dispatcher is not wired. */
    readonly available?: boolean
    readonly enabledDestinationCount: () => Promise<number>
    readonly record: (record: LogDrainRecord) => void
    readonly flushNow: () => Promise<LogDrainFlushResult>
}

export class RuntimeAppLogDrainPort extends Context.Service<
    RuntimeAppLogDrainPort,
    RuntimeAppLogDrainPortShape
>()('runtime/RuntimeAppLogDrainPort') {}

export type RuntimeAppLogDrainServiceOptions = {
    readonly now?: () => Date
    readonly owner?: string
}

export type RuntimeAppLogDrainRunInput = {
    readonly now?: Date
    readonly source?: string | null
    readonly batchSize?: number
    readonly leaseMs?: number
    readonly owner?: string
}

export type RuntimeAppLogDrainServiceShape = {
    readonly runOnce: (
        input?: RuntimeAppLogDrainRunInput
    ) => Effect.Effect<
        RuntimeAppLogDrainRunResult,
        never,
        RuntimeAppLogDrainRepository
    >
}

type Outcome<A> =
    | { readonly ok: true; readonly value: A }
    | { readonly ok: false; readonly error: string }

function errorText(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    return String(cause).slice(0, 500)
}

function safe<A>(fn: () => Promise<A>): Effect.Effect<Outcome<A>> {
    return Effect.promise(async (): Promise<Outcome<A>> => {
        try {
            return { ok: true, value: await fn() }
        } catch (cause) {
            return { ok: false, error: errorText(cause) }
        }
    })
}

function resultOf(input: {
    readonly status: RuntimeAppLogDrainRunStatus
    readonly scanned?: number
    readonly enqueued?: number
    readonly batches?: number
    readonly cursor?: RuntimeAppLogDrainCursor | null
    readonly reason?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly error?: string | null
}): RuntimeAppLogDrainRunResult {
    return {
        status: input.status,
        scanned: input.scanned ?? 0,
        enqueued: input.enqueued ?? 0,
        batches: input.batches ?? 0,
        cursor: input.cursor ?? null,
        reason: input.reason ?? null,
        dependency: input.dependency ?? null,
        manualPath: input.manualPath ?? null,
        error: input.error ?? null,
    }
}

/**
 * One bounded pass over persisted app-emitted runtime_logs rows.
 *
 * The persisted `(received_at, id)` checkpoint is advanced only after rows were
 * enqueued and the dispatcher flush completed. Missing/unavailable dispatcher
 * returns a typed refusal and never claims delivery; zero configured drains is
 * an honest skipped/no-op that leaves the cursor in place so a later drain can
 * receive the backlog.
 */
export class RuntimeAppLogDrainService extends Context.Service<
    RuntimeAppLogDrainService,
    RuntimeAppLogDrainServiceShape
>()('runtime/RuntimeAppLogDrainService') {
    static readonly live = class RuntimeAppLogDrainServiceImpl implements RuntimeAppLogDrainServiceShape {
        private readonly now: () => Date
        private readonly defaultOwner: string

        constructor(options: RuntimeAppLogDrainServiceOptions = {}) {
            this.now = options.now ?? (() => new Date())
            this.defaultOwner =
                options.owner ??
                `app-log-drain:${String(process.pid)}:${String(Math.random()).slice(2, 8)}`
        }

        runOnce(
            input: RuntimeAppLogDrainRunInput = {}
        ): ReturnType<RuntimeAppLogDrainServiceShape['runOnce']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RuntimeAppLogDrainRepository
                const now = input.now ?? this.now()
                const owner = input.owner ?? this.defaultOwner
                const source =
                    input.source === undefined ? 'emit' : input.source
                const batchSize = Math.max(
                    1,
                    input.batchSize ?? RUNTIME_APP_LOG_DRAIN_DEFAULT_BATCH_SIZE
                )
                const leaseMs = Math.max(
                    1,
                    input.leaseMs ?? RUNTIME_APP_LOG_DRAIN_DEFAULT_LEASE_MS
                )
                const startedAt = now

                const finish = async (params: {
                    readonly status: RuntimeAppLogDrainRunStatus
                    readonly scanned: number
                    readonly enqueued: number
                    readonly batches: number
                    readonly cursor: RuntimeAppLogDrainCursor | null
                    readonly lastError: string | null
                    readonly refusalCode: string | null
                    readonly dependency: string | null
                    readonly manualPath: string | null
                }): Promise<string | null> => {
                    const run: RuntimeAppLogDrainRunInsert = {
                        status: params.status,
                        scanned: params.scanned,
                        enqueued: params.enqueued,
                        batches: params.batches,
                        refusalCode: params.refusalCode,
                        dependency: params.dependency,
                        manualPath: params.manualPath,
                        error: params.lastError,
                        startedAt,
                        finishedAt: now,
                    }
                    try {
                        const completed = await repository.completeRun({
                            owner,
                            now,
                            cursor: params.cursor,
                            lastError: params.lastError,
                            run,
                        })
                        return completed ? null : 'app_log_drain_lease_lost'
                    } catch (cause) {
                        return errorText(cause)
                    }
                }

                const claimed = yield* safe(() =>
                    repository.claimLease({ owner, now, leaseMs })
                )
                if (!claimed.ok) {
                    return resultOf({
                        status: 'failed',
                        error: claimed.error,
                    })
                }
                if (claimed.value === null) {
                    return resultOf({
                        status: 'skipped',
                        reason: 'lease_held',
                    })
                }
                const currentCursor = claimed.value.cursor

                const portOption = yield* Effect.serviceOption(
                    RuntimeAppLogDrainPort
                )
                const port = Option.isSome(portOption) ? portOption.value : null
                if (port === null || port.available === false) {
                    const refused = {
                        ...logDrainRefusalResult('log_drains_unavailable'),
                        cursor: currentCursor,
                    }
                    yield* safe(() =>
                        finish({
                            status: 'refused',
                            scanned: 0,
                            enqueued: 0,
                            batches: 0,
                            cursor: null,
                            lastError: 'log_drain_unavailable',
                            refusalCode: refused.reason,
                            dependency: refused.dependency,
                            manualPath: refused.manualPath,
                        })
                    )
                    return refused
                }

                const destinations = yield* safe(() =>
                    port.enabledDestinationCount()
                )
                if (!destinations.ok) {
                    const refused = {
                        ...logDrainRefusalResult(destinations.error),
                        cursor: currentCursor,
                    }
                    yield* safe(() =>
                        finish({
                            status: 'refused',
                            scanned: 0,
                            enqueued: 0,
                            batches: 0,
                            cursor: null,
                            lastError: destinations.error,
                            refusalCode: refused.reason,
                            dependency: refused.dependency,
                            manualPath: refused.manualPath,
                        })
                    )
                    return refused
                }
                if (destinations.value === 0) {
                    yield* safe(() =>
                        finish({
                            status: 'skipped',
                            scanned: 0,
                            enqueued: 0,
                            batches: 0,
                            cursor: null,
                            lastError: null,
                            refusalCode: null,
                            dependency: null,
                            manualPath: null,
                        })
                    )
                    return resultOf({
                        status: 'skipped',
                        reason: 'no_drains',
                        cursor: currentCursor,
                    })
                }

                const listed = yield* safe(() =>
                    repository.listSourceRows({
                        source,
                        after: currentCursor,
                        limit: batchSize,
                    })
                )
                if (!listed.ok) {
                    yield* safe(() =>
                        finish({
                            status: 'failed',
                            scanned: 0,
                            enqueued: 0,
                            batches: 0,
                            cursor: null,
                            lastError: listed.error,
                            refusalCode: null,
                            dependency: null,
                            manualPath: null,
                        })
                    )
                    return resultOf({
                        status: 'failed',
                        cursor: currentCursor,
                        error: listed.error,
                    })
                }

                const rows = listed.value
                const seen = new Set<string>()
                const unique: RuntimeAppLogDrainSourceRow[] = []
                for (const row of rows) {
                    if (seen.has(row.id)) continue
                    seen.add(row.id)
                    unique.push(row)
                }
                if (unique.length === 0) {
                    const finishError = yield* safe(() =>
                        finish({
                            status: 'succeeded',
                            scanned: 0,
                            enqueued: 0,
                            batches: 0,
                            cursor: null,
                            lastError: null,
                            refusalCode: null,
                            dependency: null,
                            manualPath: null,
                        })
                    )
                    return resultOf({
                        status: 'succeeded',
                        scanned: 0,
                        cursor: currentCursor,
                        error: finishError.ok
                            ? finishError.value
                            : finishError.error,
                    })
                }

                let enqueued = 0
                let lastEnqueued: RuntimeAppLogDrainSourceRow | null = null
                let recordError: string | null = null
                for (const row of unique) {
                    try {
                        port.record(toAppLogDrainRecord(row))
                        enqueued += 1
                        lastEnqueued = row
                    } catch (cause) {
                        recordError = errorText(cause)
                        break
                    }
                }

                if (recordError !== null) {
                    const status: RuntimeAppLogDrainRunStatus =
                        enqueued > 0 ? 'partial' : 'failed'
                    const nextCursor =
                        enqueued > 0 && lastEnqueued !== null
                            ? cursorOfRow(lastEnqueued)
                            : null
                    const finishError = yield* safe(() =>
                        finish({
                            status,
                            scanned: rows.length,
                            enqueued,
                            batches: 0,
                            cursor: nextCursor,
                            lastError: recordError,
                            refusalCode: null,
                            dependency: null,
                            manualPath: null,
                        })
                    )
                    return resultOf({
                        status,
                        scanned: rows.length,
                        enqueued,
                        cursor: nextCursor ?? currentCursor,
                        error: finishError.ok
                            ? recordError
                            : `${recordError}; ${finishError.error}`,
                    })
                }

                const flushed = yield* safe(() => port.flushNow())
                if (!flushed.ok) {
                    const finishError = yield* safe(() =>
                        finish({
                            status: 'failed',
                            scanned: rows.length,
                            enqueued,
                            batches: 0,
                            cursor: null,
                            lastError: flushed.error,
                            refusalCode: null,
                            dependency: null,
                            manualPath: null,
                        })
                    )
                    return resultOf({
                        status: 'failed',
                        scanned: rows.length,
                        enqueued,
                        cursor: currentCursor,
                        error: finishError.ok
                            ? flushed.error
                            : `${flushed.error}; ${finishError.error}`,
                    })
                }

                const lastUnique = unique.at(-1)
                if (lastUnique === undefined) {
                    throw new Error('log drain batch is empty')
                }
                const nextCursor = cursorOfRow(lastUnique)
                const finishError = yield* safe(() =>
                    finish({
                        status: 'succeeded',
                        scanned: rows.length,
                        enqueued,
                        batches: flushed.value.batches,
                        cursor: nextCursor,
                        lastError: null,
                        refusalCode: null,
                        dependency: null,
                        manualPath: null,
                    })
                )
                return resultOf({
                    status: 'succeeded',
                    scanned: rows.length,
                    enqueued,
                    batches: flushed.value.batches,
                    cursor: nextCursor,
                    error: finishError.ok
                        ? finishError.value
                        : finishError.error,
                })
            })
        }
    }
}
