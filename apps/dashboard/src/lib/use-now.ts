'use client'

import { useSyncExternalStore } from 'react'

/**
 * The current time, refreshed while the component is on screen.
 *
 * `Date.now()` in render is impure and makes React Compiler skip the component; a clock is an
 * external store, so `useSyncExternalStore` is the idiomatic way to read it. The server snapshot
 * is 0 so the first HTML and the hydration render agree; the client snapshot takes over at once.
 */
export function useNow(intervalMs = 30_000): number {
    return useSyncExternalStore(
        (onChange) => {
            const timer = setInterval(onChange, intervalMs)
            return () => {
                clearInterval(timer)
            }
        },
        () => Date.now(),
        () => 0
    )
}
