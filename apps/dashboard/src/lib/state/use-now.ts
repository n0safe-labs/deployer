'use client'

import { useCallback, useSyncExternalStore } from 'react'

/**
 * The window's clock, refreshed while the component is on screen.
 *
 * `Date.now()` in render is impure and makes React Compiler skip the component; a clock is an
 * external store, so `useSyncExternalStore` is the idiomatic way to read it. The snapshot must
 * stay identical between ticks: React compares it after every commit and re-renders forever when
 * a fresh `Date.now()` comes back. The bucket start is that stable snapshot.
 */
export function nowSnapshot(nowMs: number, intervalMs: number): number {
    return Math.floor(nowMs / intervalMs) * intervalMs
}

const SERVER_SNAPSHOT = () => 0

export function useNow(intervalMs = 30_000): number {
    const subscribe = useCallback(
        (onChange: () => void) => {
            const timer = setInterval(onChange, intervalMs)
            return () => {
                clearInterval(timer)
            }
        },
        [intervalMs]
    )
    const getSnapshot = useCallback(
        () => nowSnapshot(Date.now(), intervalMs),
        [intervalMs]
    )
    return useSyncExternalStore(subscribe, getSnapshot, SERVER_SNAPSHOT)
}
