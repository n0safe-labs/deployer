'use client'

import { useSyncExternalStore } from 'react'

/**
 * A small reactive store for preview data you can change.
 *
 * A mocked screen is only convincing if its buttons work: add a variable, stop a database,
 * delete a registry, and the list reflects it. The store keeps that state in memory for the tab
 * (a reload starts from the seed again, which is exactly what "preview" should mean) and tells
 * React when it changed.
 *
 * ```ts
 * const databases = createStore(() => seedDatabases())
 * const rows = useStore(databases)                       // re-renders on change
 * databases.update((all) => all.filter((d) => d.id !== id))
 * ```
 */
export interface Store<T> {
    get(): T
    set(next: T): void
    update(change: (current: T) => T): void
    subscribe(listener: () => void): () => void
    /** Back to the seed. */
    reset(): void
}

export function createStore<T>(seed: () => T): Store<T> {
    let value: T | undefined
    const listeners = new Set<() => void>()
    const read = (): T => {
        if (value === undefined) value = seed()
        return value
    }
    return {
        get: read,
        set(next) {
            value = next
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
        reset() {
            this.set(seed())
        },
    }
}

export function useStore<T>(store: Store<T>): T {
    return useSyncExternalStore(
        (onChange) => store.subscribe(onChange),
        () => store.get(),
        () => store.get()
    )
}

/** Resolves after `ms`: gives a preview request the weight of a real one. */
export function wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms)
    })
}

let counter = 0
/** A unique, readable id for a thing created in the preview. */
export function nextId(prefix: string): string {
    counter += 1
    return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}`
}
