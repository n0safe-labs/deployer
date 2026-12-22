'use client'

import { useEffect, useSyncExternalStore } from 'react'

import { isActiveOutboxStatus, retryDelayMs } from '@/lib/offline/outbox'
import { outboxStore, type OutboxSnapshot } from '@/lib/offline/outbox-store'
import { useOnline } from '@/lib/offline/use-online'

import { offlineOutboxHandlers } from './network/replay'

const SERVER_SNAPSHOT: OutboxSnapshot = {
    items: [],
    persisted: true,
    droppedOnLoad: false,
}

function subscribeOutbox(listener: () => void): () => void {
    return outboxStore.subscribe(listener)
}

function getOutboxSnapshot(): OutboxSnapshot {
    return outboxStore.getSnapshot()
}

function getServerSnapshot(): OutboxSnapshot {
    return SERVER_SNAPSHOT
}

function useOutboxSnapshot(): OutboxSnapshot {
    return useSyncExternalStore(
        subscribeOutbox,
        getOutboxSnapshot,
        getServerSnapshot
    )
}

/**
 * Subscribe to the offline ledger, replay when online and schedule the bounded
 * retry/expiry timers (one `setTimeout` each, never a poll). Mounted by the
 * status panel or standalone wherever replay should be active.
 */
export function useOutboxReplay(): OutboxSnapshot {
    const online = useOnline()
    const snapshot = useOutboxSnapshot()

    useEffect(() => {
        if (!online) return
        void outboxStore.replay(offlineOutboxHandlers)
    }, [online])

    useEffect(() => {
        if (!online) return
        const retrying = snapshot.items.filter(
            (item) => item.status === 'retrying'
        )
        if (retrying.length === 0) return
        const attempts = Math.max(...retrying.map((item) => item.attempts))
        const timer = window.setTimeout(() => {
            void outboxStore.replay(offlineOutboxHandlers)
        }, retryDelayMs(attempts))
        return () => {
            window.clearTimeout(timer)
        }
    }, [online, snapshot.items])

    useEffect(() => {
        const expiries = snapshot.items
            .filter((item) => isActiveOutboxStatus(item.status))
            .map((item) => Date.parse(item.expiresAt))
            .filter((value) => !Number.isNaN(value))
        if (expiries.length === 0) return
        const nextExpiry = Math.min(...expiries)
        const delay = Math.max(0, Math.min(60_000, nextExpiry - Date.now()))
        const timer = window.setTimeout(() => {
            outboxStore.expire()
        }, delay)
        return () => {
            window.clearTimeout(timer)
        }
    }, [snapshot.items])

    return snapshot
}

export interface UseOutboxResult extends OutboxSnapshot {
    readonly remove: (id: string) => void
    readonly retry: (id: string) => void
    readonly clearSucceeded: () => void
    readonly replayNow: () => void
}

export function useOutbox(): UseOutboxResult {
    const snapshot = useOutboxReplay()
    return {
        ...snapshot,
        remove: (id: string) => {
            outboxStore.remove(id)
        },
        retry: (id: string) => {
            outboxStore.retry(id)
        },
        clearSucceeded: () => {
            outboxStore.clearSucceeded()
        },
        replayNow: () => {
            void outboxStore.replay(offlineOutboxHandlers)
        },
    }
}
