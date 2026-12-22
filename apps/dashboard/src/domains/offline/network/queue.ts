/**
 * Safe-action wiring for offline queues.
 *
 * `sendOrQueueMutation` sends online and only queues when the browser is
 * offline or the server/worker answers the typed `offline_read_only` refusal.
 * While queued it always throws a typed error: the mutation never resolves as a
 * success, so existing success toasts, invalidations and sheet close handlers
 * do not run until a real replay succeeds and the query refetches.
 */

import { isOffline, offlineRefusalFromError } from '@/lib/offline/policy'
import {
    OutboxRefusalError,
    type OutboxItem,
    type OutboxPayloadByKind,
    type QueueableOutboxKind,
} from '@/lib/offline/outbox'
import { outboxStore } from '@/lib/offline/outbox-store'

import { OFFLINE_OUTBOX_COPY } from '../copy'

export class OfflineQueuedError extends Error {
    readonly code = 'offline_queued' as const
    readonly item: OutboxItem

    constructor(item: OutboxItem, duplicate: boolean) {
        super(OFFLINE_OUTBOX_COPY.queuedNotApplied(item.kind, duplicate))
        this.name = 'OfflineQueuedError'
        this.item = item
    }
}

function queuedOrRefused<K extends QueueableOutboxKind>(
    kind: K,
    payload: OutboxPayloadByKind[K]
): Error {
    const result = outboxStore.enqueue(kind, payload)
    if (!result.ok) return new OutboxRefusalError(result)
    return new OfflineQueuedError(result.item, result.duplicate)
}

export async function sendOrQueueMutation<T, K extends QueueableOutboxKind>(
    kind: K,
    payload: OutboxPayloadByKind[K],
    send: () => Promise<T>
): Promise<T> {
    if (isOffline()) {
        throw queuedOrRefused(kind, payload)
    }
    try {
        return await send()
    } catch (error) {
        if (offlineRefusalFromError(error)) {
            throw queuedOrRefused(kind, payload)
        }
        throw error
    }
}
