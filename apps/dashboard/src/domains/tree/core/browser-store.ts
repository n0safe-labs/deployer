'use client'

import { useSyncExternalStore } from 'react'

/**
 * A small store kept in this browser's localStorage, for things the platform has no place for yet
 * (draft services, dismissed setup rows). Everything built on it is labelled Preview on screen:
 * it is per browser and is lost with the browser's data.
 *
 * Reading and writing never throw: private windows, blocked storage and bad JSON all fall back to
 * the empty value, and the page renders the same without it.
 */
export interface BrowserStore<T> {
    get(): T
    set(next: T): void
    update(change: (current: T) => T): void
    subscribe(listener: () => void): () => void
    /** What the server render and a browser without storage see. */
    readonly empty: T
}

export function createBrowserStore<T>(
    storageKey: string,
    empty: T,
    parse: (raw: unknown) => T
): BrowserStore<T> {
    let cache: T | undefined
    const listeners = new Set<() => void>()

    const read = (): T => {
        if (cache !== undefined) return cache
        if (typeof window === 'undefined') return empty
        let loaded = empty
        try {
            const text = window.localStorage.getItem(storageKey)
            if (text !== null) loaded = parse(JSON.parse(text))
        } catch {
            loaded = empty
        }
        cache = loaded
        return loaded
    }

    return {
        empty,
        get: read,
        set(next) {
            cache = next
            try {
                window.localStorage.setItem(storageKey, JSON.stringify(next))
            } catch {
                // Storage is unavailable: the change lasts for this page only.
            }
            for (const listener of listeners) listener()
        },
        update(change) {
            this.set(change(read()))
        },
        subscribe(listener) {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
    }
}

export function useBrowserStore<T>(store: BrowserStore<T>): T {
    return useSyncExternalStore(
        (onChange) => store.subscribe(onChange),
        () => store.get(),
        () => store.empty
    )
}
