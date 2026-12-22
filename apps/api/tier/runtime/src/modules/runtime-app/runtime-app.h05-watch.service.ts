import {
    RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT,
    evaluateConditionalNotModified,
} from '@deployer/runtime-app-contracts'

import {
    isValidWatchCursorId,
    resolveWatchCursorTtlSeconds,
    resolveWatchHistoryLimit,
    resolveWatchMaxEventsPerScope,
    resolveWatchRetentionHours,
    watchRetentionFrom,
    type RuntimeAppWatchEnv,
    type RuntimeAppWatchScopeDescriptor,
} from './runtime-app.h05-watch.rules'
import type {
    RuntimeAppWatchCommitInput,
    RuntimeAppWatchCommitResult,
    RuntimeAppWatchCursorRecord,
    RuntimeAppWatchEventRecord,
    RuntimeAppWatchHead,
    RuntimeAppWatchPersistence,
    RuntimeAppWatchPruneOptions,
    RuntimeAppWatchPruneResult,
} from './runtime-app.h05-watch.repository'
import { RuntimeAppWatchCursorError } from './runtime-app.watch'

export type WatchWaitOutcome = 'notified' | 'timeout' | 'aborted'

type WaitWaiter = {
    readonly notify: () => void
}

type WaitChannel = {
    readonly waiters: Set<WaitWaiter>
    listenerClose: (() => Promise<void> | void) | null
    attaching: Promise<void> | null
}

/**
 * Event-driven shared waiter for long-poll watch requests. One LISTEN
 * connection is shared per scope while waiters are active; timers only bound
 * the request deadline (there is no polling loop). Timeout/abort always
 * removes the waiter and closes the listener when the last waiter leaves.
 */
export class WatchWaitHub {
    private readonly channels = new Map<string, WaitChannel>()

    async wait(
        scopeKey: string,
        listen: (onChange: () => void) => Promise<() => Promise<void> | void>,
        timeoutMs: number,
        signal?: AbortSignal
    ): Promise<WatchWaitOutcome> {
        if (signal?.aborted === true) return 'aborted'
        if (timeoutMs <= 0) return 'timeout'
        let channel = this.channels.get(scopeKey)
        if (channel === undefined) {
            channel = {
                waiters: new Set(),
                listenerClose: null,
                attaching: null,
            }
            this.channels.set(scopeKey, channel)
        }
        const active = channel
        if (active.attaching === null) {
            active.attaching = (async () => {
                const close = await listen(() => {
                    for (const waiter of [...active.waiters]) {
                        waiter.notify()
                    }
                })
                active.listenerClose = close ?? null
            })()
        }
        try {
            await active.attaching
        } catch (error) {
            if (this.channels.get(scopeKey) === active) {
                this.channels.delete(scopeKey)
            }
            active.attaching = null
            throw error
        }

        return await new Promise<WatchWaitOutcome>((resolve) => {
            let settled = false
            let timer: ReturnType<typeof setTimeout> | null = null
            const onAbort = (): void => {
                void cleanup('aborted')
            }
            const cleanup = async (
                outcome: WatchWaitOutcome
            ): Promise<void> => {
                if (settled) return
                settled = true
                if (timer !== null) clearTimeout(timer)
                signal?.removeEventListener('abort', onAbort)
                active.waiters.delete(waiter)
                if (active.waiters.size === 0) {
                    if (this.channels.get(scopeKey) === active) {
                        this.channels.delete(scopeKey)
                    }
                    const close = active.listenerClose
                    active.listenerClose = null
                    active.attaching = null
                    if (close !== null) {
                        try {
                            await close()
                        } catch {
                            // Cleanup is best effort; the waiter is done.
                        }
                    }
                }
                resolve(outcome)
            }
            const waiter: WaitWaiter = {
                notify: () => {
                    void cleanup('notified')
                },
            }
            active.waiters.add(waiter)
            timer = setTimeout(() => {
                void cleanup('timeout')
            }, timeoutMs)
            if (signal !== undefined) {
                if (signal.aborted) {
                    void cleanup('aborted')
                    return
                }
                signal.addEventListener('abort', onAbort, { once: true })
            }
        })
    }

    async close(): Promise<void> {
        const entries = [...this.channels.entries()]
        for (const [key, channel] of entries) {
            this.channels.delete(key)
            const close = channel.listenerClose
            channel.listenerClose = null
            channel.attaching = null
            if (close !== null) {
                try {
                    await close()
                } catch {
                    // Best effort shutdown cleanup.
                }
            }
        }
    }
}

export async function resolveWatchCursorRow(
    persistence: Pick<RuntimeAppWatchPersistence, 'getWatchCursor'>,
    scope: RuntimeAppWatchScopeDescriptor,
    raw: string | null | undefined,
    now: Date
): Promise<RuntimeAppWatchCursorRecord | null> {
    if (raw === null || raw === undefined) return null
    if (!isValidWatchCursorId(raw)) {
        throw new RuntimeAppWatchCursorError('invalid')
    }
    const cursor = await persistence.getWatchCursor(raw)
    if (cursor === null) {
        throw new RuntimeAppWatchCursorError('invalid')
    }
    if (
        cursor.kind !== scope.kind ||
        cursor.scopeKey !== scope.scopeKey ||
        cursor.organizationId !== scope.organizationId
    ) {
        throw new RuntimeAppWatchCursorError('invalid')
    }
    if (cursor.expiresAt.getTime() <= now.getTime()) {
        throw new RuntimeAppWatchCursorError('expired')
    }
    return cursor
}

export async function validateWatchCursorSequence(
    persistence: Pick<RuntimeAppWatchPersistence, 'oldestWatchEventSequence'>,
    scope: RuntimeAppWatchScopeDescriptor,
    cursor: RuntimeAppWatchCursorRecord,
    head: RuntimeAppWatchHead,
    now: Date
): Promise<void> {
    if (cursor.expiresAt.getTime() <= now.getTime()) {
        throw new RuntimeAppWatchCursorError('expired')
    }
    if (cursor.lastSequence > head.sequence) {
        throw new RuntimeAppWatchCursorError('expired')
    }
    if (cursor.lastSequence < head.sequence) {
        const oldest = await persistence.oldestWatchEventSequence(
            scope.scopeKey
        )
        if (oldest === null || cursor.lastSequence < oldest - 1) {
            throw new RuntimeAppWatchCursorError('expired')
        }
    }
}

export async function issueWatchCursor(
    persistence: Pick<RuntimeAppWatchPersistence, 'createWatchCursor'>,
    scope: RuntimeAppWatchScopeDescriptor,
    lastSequence: number,
    now: Date,
    env: RuntimeAppWatchEnv
): Promise<string> {
    const cursor = await persistence.createWatchCursor({
        kind: scope.kind,
        scopeKey: scope.scopeKey,
        organizationId: scope.organizationId,
        lastSequence,
        now,
        ttlSeconds: resolveWatchCursorTtlSeconds(env),
    })
    return cursor.id
}

export async function commitWatchSnapshot(
    persistence: Pick<RuntimeAppWatchPersistence, 'commitWatchSnapshot'>,
    input: Omit<
        RuntimeAppWatchCommitInput,
        'maxEventsPerScope' | 'retentionHours'
    > & {
        readonly env: RuntimeAppWatchEnv
    }
): Promise<RuntimeAppWatchCommitResult> {
    const { env, ...rest } = input
    return persistence.commitWatchSnapshot({
        ...rest,
        maxEventsPerScope: resolveWatchMaxEventsPerScope(env),
        retentionHours: resolveWatchRetentionHours(env),
    })
}

export async function pruneWatchHistory(
    persistence: Pick<RuntimeAppWatchPersistence, 'pruneWatch'>,
    now: Date,
    env: RuntimeAppWatchEnv,
    overrides: Partial<RuntimeAppWatchPruneOptions> = {}
): Promise<RuntimeAppWatchPruneResult> {
    return persistence.pruneWatch(now, {
        retentionHours:
            overrides.retentionHours ?? resolveWatchRetentionHours(env),
        maxEventsPerScope:
            overrides.maxEventsPerScope ?? resolveWatchMaxEventsPerScope(env),
        ...(overrides.batchLimit === undefined
            ? {}
            : { batchLimit: overrides.batchLimit }),
    })
}

export type WatchHistoryResult<TEvent> = {
    readonly events: TEvent[]
    readonly nextCursor: string | null
    readonly hasMore: boolean
    readonly retentionFrom: string
    readonly generatedAt: string
}

export async function readWatchHistory<TEvent>(input: {
    readonly persistence: RuntimeAppWatchPersistence
    readonly scope: RuntimeAppWatchScopeDescriptor
    readonly after?: string | null
    readonly limit?: number | null
    readonly now: Date
    readonly env: RuntimeAppWatchEnv
    readonly ensureCurrent: () => Promise<RuntimeAppWatchHead>
    readonly toHistoryEvent: (
        record: RuntimeAppWatchEventRecord,
        cursor: string
    ) => TEvent
}): Promise<WatchHistoryResult<TEvent>> {
    const limit = resolveWatchHistoryLimit(
        input.limit ?? RUNTIME_WATCH_HISTORY_LIMIT_DEFAULT
    )
    const cursorRow = await resolveWatchCursorRow(
        input.persistence,
        input.scope,
        input.after ?? null,
        input.now
    )
    const head = await input.ensureCurrent()
    if (cursorRow !== null) {
        await validateWatchCursorSequence(
            input.persistence,
            input.scope,
            cursorRow,
            head,
            input.now
        )
    }
    const afterSequence = cursorRow?.lastSequence ?? 0
    const rows = await input.persistence.listWatchEventsAfter(
        input.scope.scopeKey,
        afterSequence,
        limit + 1
    )
    const hasMore = rows.length > limit
    const pageRows = hasMore ? rows.slice(0, limit) : rows
    const events: TEvent[] = []
    let nextCursor: string | null = null
    for (const row of pageRows) {
        const cursor = await issueWatchCursor(
            input.persistence,
            input.scope,
            row.sequence,
            input.now,
            input.env
        )
        nextCursor = cursor
        events.push(input.toHistoryEvent(row, cursor))
    }
    return {
        events,
        nextCursor,
        hasMore,
        retentionFrom: watchRetentionFrom(
            input.now,
            resolveWatchRetentionHours(input.env)
        ).toISOString(),
        generatedAt: input.now.toISOString(),
    }
}

export type WatchPollOutcome<TSnapshot, THistoryEvent> = {
    readonly httpStatus: 200 | 304
    readonly notModified: boolean
    readonly timedOut: boolean
    readonly cursor: string
    readonly head: RuntimeAppWatchHead
    readonly event?: THistoryEvent
    readonly snapshot?: TSnapshot
    readonly changedKeys?: string[]
}

type PollEvaluation<TSnapshot, THistoryEvent> =
    | {
          readonly kind: 'notModified'
          readonly head: RuntimeAppWatchHead
          readonly snapshot: TSnapshot
      }
    | {
          readonly kind: 'modified'
          readonly head: RuntimeAppWatchHead
          readonly snapshot: TSnapshot
          readonly eventRecord: RuntimeAppWatchEventRecord | null
      }

export async function pollWatch<TSnapshot, THistoryEvent>(input: {
    readonly persistence: RuntimeAppWatchPersistence
    readonly scope: RuntimeAppWatchScopeDescriptor
    readonly after?: string | null
    readonly waitMs: number
    readonly ifNoneMatch?: string | null
    readonly ifModifiedSince?: string | null
    readonly now: () => Date
    readonly env: RuntimeAppWatchEnv
    readonly waitHub: WatchWaitHub
    readonly listen: (
        onChange: () => void
    ) => Promise<() => Promise<void> | void>
    readonly signal?: AbortSignal
    readonly loadCurrent: () => Promise<{
        readonly head: RuntimeAppWatchHead
        readonly snapshot: TSnapshot
    }>
    readonly toHistoryEvent: (
        record: RuntimeAppWatchEventRecord,
        cursor: string
    ) => THistoryEvent
}): Promise<WatchPollOutcome<TSnapshot, THistoryEvent>> {
    const initialNow = input.now()
    const cursorRow = await resolveWatchCursorRow(
        input.persistence,
        input.scope,
        input.after ?? null,
        initialNow
    )
    let current = await input.loadCurrent()
    if (cursorRow !== null) {
        await validateWatchCursorSequence(
            input.persistence,
            input.scope,
            cursorRow,
            current.head,
            initialNow
        )
    }

    const evaluate = async (state: {
        readonly head: RuntimeAppWatchHead
        readonly snapshot: TSnapshot
    }): Promise<PollEvaluation<TSnapshot, THistoryEvent>> => {
        const pendingEvent =
            cursorRow === null
                ? null
                : await input.persistence.latestWatchEventAfter(
                      input.scope.scopeKey,
                      cursorRow.lastSequence
                  )
        const conditional =
            pendingEvent === null &&
            evaluateConditionalNotModified({
                etag: state.head.etag,
                lastModified: state.head.lastModified,
                ifNoneMatch: input.ifNoneMatch ?? null,
                ifModifiedSince: input.ifModifiedSince ?? null,
            })
        if (conditional) {
            return {
                kind: 'notModified',
                head: state.head,
                snapshot: state.snapshot,
            }
        }
        return {
            kind: 'modified',
            head: state.head,
            snapshot: state.snapshot,
            eventRecord: pendingEvent,
        }
    }

    const buildModified = async (
        evaluation: Extract<
            PollEvaluation<TSnapshot, THistoryEvent>,
            { readonly kind: 'modified' }
        >,
        timedOut: boolean
    ): Promise<WatchPollOutcome<TSnapshot, THistoryEvent>> => {
        const sequence =
            evaluation.eventRecord?.sequence ?? evaluation.head.sequence
        const cursor = await issueWatchCursor(
            input.persistence,
            input.scope,
            sequence,
            input.now(),
            input.env
        )
        const event =
            evaluation.eventRecord === null
                ? undefined
                : input.toHistoryEvent(evaluation.eventRecord, cursor)
        return {
            httpStatus: 200,
            notModified: false,
            timedOut,
            cursor,
            head: evaluation.head,
            ...(event === undefined ? {} : { event }),
            snapshot: evaluation.snapshot,
            ...(event === undefined
                ? {}
                : { changedKeys: evaluation.eventRecord?.changedKeys ?? [] }),
        }
    }

    const buildNotModified = async (
        head: RuntimeAppWatchHead,
        timedOut: boolean
    ): Promise<WatchPollOutcome<TSnapshot, THistoryEvent>> => {
        const cursor = await issueWatchCursor(
            input.persistence,
            input.scope,
            head.sequence,
            input.now(),
            input.env
        )
        return {
            httpStatus: 304,
            notModified: true,
            timedOut,
            cursor,
            head,
        }
    }

    const immediate = await evaluate(current)
    if (immediate.kind === 'modified') {
        return buildModified(immediate, false)
    }
    if (input.waitMs <= 0) {
        return buildNotModified(immediate.head, false)
    }

    const deadline = Date.now() + input.waitMs
    let lastHead = immediate.head
    for (;;) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) {
            return buildNotModified(lastHead, true)
        }
        const outcome = await input.waitHub.wait(
            input.scope.scopeKey,
            input.listen,
            remaining,
            input.signal
        )
        if (outcome === 'aborted') {
            const error = new Error('Watch poll aborted')
            error.name = 'AbortError'
            throw error
        }
        if (outcome === 'timeout') {
            return buildNotModified(lastHead, true)
        }
        current = await input.loadCurrent()
        const now = input.now()
        if (cursorRow !== null) {
            await validateWatchCursorSequence(
                input.persistence,
                input.scope,
                cursorRow,
                current.head,
                now
            )
        }
        lastHead = current.head
        const next = await evaluate(current)
        if (next.kind === 'modified') {
            return buildModified(next, false)
        }
    }
}
