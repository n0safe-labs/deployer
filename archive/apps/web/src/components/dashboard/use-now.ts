'use client'

import { useCallback, useSyncExternalStore } from 'react'

import { now } from '@/lib/format/time'

/**
 * The last tick, shared by every consumer of the clock.
 *
 * A snapshot must be a stable value between notifications, so it cannot be
 * `Date.now()` itself. Each subscription interval writes it and then notifies.
 */

let current = 0

/**
 * A clock that re-renders its consumer every `intervalMs`, so "last seen 3 min
 * ago" and staleness keep ageing on a screen that is otherwise static.
 *
 * ── WHY IT STARTS AT 0, NOT `Date.now()` ────────────────────────────────────
 * This app runs with `cacheComponents: true`, and Next refuses to prerender a tree
 * that reads an unstable value during render:
 *
 *   Error: Route "/dashboard/network": Next.js encountered the unstable value
 *   `Date.now()` while prerendering.
 *
 * Reading the clock therefore happens in the subscription (after mount), and the
 * server snapshot is 0, so the server and the first client render agree. Consumers
 * that cannot tolerate the placeholder should render an absolute time until the
 * value is non-zero.
 */
export function useNow(intervalMs = 30_000): number {
    const subscribe = useCallback(
        (notify: () => void) => {
            current = now()
            const id = window.setInterval(() => {
                current = now()
                notify()
            }, intervalMs)
            return () => {
                window.clearInterval(id)
            }
        },
        [intervalMs]
    )

    return useSyncExternalStore(
        subscribe,
        () => current,
        () => 0
    )
}
