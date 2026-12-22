/**
 * The browser store around the pure outbox engine.
 *
 * One snapshot per change; writes go through `saveOutbox` and a failed write
 * (quota/full or blocked storage) is reported honestly as `persisted: false`
 * while the in-memory ledger keeps working for this tab. Nothing here throws
 * on storage access; every failure becomes a snapshot state the UI can word.
 */

import {
    clearSucceededOutbox,
    enqueueOutbox,
    expireOutbox,
    loadOutbox,
    outboxStorage,
    removeOutboxItem,
    replayOutbox,
    retryOutboxItem,
    saveOutbox,
    type EnqueueOutboxInput,
    type EnqueueOutboxResult,
    type OutboxItem,
    type OutboxReplayHandlers,
    type ReplayOutboxResult,
} from './outbox'
import { isOffline } from './policy'

export interface OutboxSnapshot {
    readonly items: readonly OutboxItem[]
    /** False when the latest write was refused by browser storage. */
    readonly persisted: boolean
    /** True when unreadable saved entries were dropped on load. */
    readonly droppedOnLoad: boolean
}

const EMPTY_SNAPSHOT: OutboxSnapshot = {
    items: [],
    persisted: true,
    droppedOnLoad: false,
}

const listeners = new Set<() => void>()
let snapshot: OutboxSnapshot | undefined
let replaying = false

function readSnapshot(): OutboxSnapshot {
    if (snapshot !== undefined) return snapshot
    if (typeof window === 'undefined') return EMPTY_SNAPSHOT
    const loaded = loadOutbox(outboxStorage())
    snapshot = {
        items: loaded.items,
        persisted: loaded.readable,
        droppedOnLoad: loaded.dropped > 0,
    }
    return snapshot
}

function commit(
    items: readonly OutboxItem[],
    options: { readonly skipSave?: boolean } = {}
): void {
    const previous = readSnapshot()
    if (items === previous.items) return
    if (typeof window === 'undefined') {
        snapshot = { ...previous, items }
        return
    }
    const persisted =
        options.skipSave === true
            ? previous.persisted
            : saveOutbox(outboxStorage(), items)
    snapshot = {
        items,
        persisted,
        droppedOnLoad: persisted ? false : previous.droppedOnLoad,
    }
    for (const listener of [...listeners]) listener()
}

export const outboxStore = {
    subscribe(listener: () => void): () => void {
        readSnapshot()
        listeners.add(listener)
        return () => {
            listeners.delete(listener)
        }
    },

    getSnapshot(): OutboxSnapshot {
        return readSnapshot()
    },

    enqueue(
        kind: string,
        payload: unknown,
        options: {
            readonly now?: number
            readonly ttlMs?: number
            readonly idempotencyKey?: string
        } = {}
    ): EnqueueOutboxResult {
        const current = readSnapshot().items
        const input = {
            kind,
            payload,
            ...options,
        } as EnqueueOutboxInput
        const result = enqueueOutbox(current, input)
        if (result.ok && !result.duplicate) {
            commit(result.items)
        }
        return result
    },

    remove(id: string): void {
        const current = readSnapshot().items
        const next = removeOutboxItem(current, id)
        if (next !== current) commit(next)
    },

    retry(id: string, now: number = Date.now()): void {
        const current = readSnapshot().items
        const next = retryOutboxItem(current, id, now)
        if (next !== current) commit(next)
    },

    clearSucceeded(): void {
        const current = readSnapshot().items
        const next = clearSucceededOutbox(current)
        if (next !== current) commit(next)
    },

    expire(now: number = Date.now()): void {
        const current = readSnapshot().items
        const next = expireOutbox(current, now)
        if (next !== current) commit(next)
    },

    async replay(
        handlers: OutboxReplayHandlers,
        now: () => number = Date.now
    ): Promise<ReplayOutboxResult | null> {
        if (replaying) return null
        replaying = true
        try {
            return await replayOutbox(readSnapshot().items, {
                online: !isOffline(),
                now,
                revalidate: handlers.revalidate,
                execute: handlers.execute,
                onChange: (next) => {
                    commit(next)
                },
            })
        } finally {
            replaying = false
        }
    },
}
