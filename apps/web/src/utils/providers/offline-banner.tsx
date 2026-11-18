'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { formatAbsolute } from '@/lib/format/time'

/**
 * The newest successful read in the cache, in epoch ms.
 *
 * The banner says "as of X", so X has to be a real answer returned by the
 * server. An empty cache (nothing has landed yet) returns `null` and the copy
 * drops the timestamp instead of inventing one.
 */
function newestDataAt(client: ReturnType<typeof useQueryClient>): number | null {
    let newest = 0
    for (const query of client.getQueryCache().getAll()) {
        newest = Math.max(newest, query.state.dataUpdatedAt)
    }
    return newest === 0 ? null : newest
}

/**
 * A connection banner, not a retry policy — and not an offline mode.
 *
 * The dashboard is a remote control for a server: when the browser is offline
 * nothing can be loaded or changed. There is no service worker and no cached
 * snapshot, so this line claims only what is true: the last data the server
 * returned, stamped with its age, plus one retry that actually asks the network.
 *
 * It is not a live region: the app's single announcer owns announcements
 * (REWORK §1.2/§5), and coming back online is already reported by the refetch.
 */
export function OfflineBanner() {
    const queryClient = useQueryClient()
    const [offline, setOffline] = useState(false)
    const [asOf, setAsOf] = useState<number | null>(null)

    useEffect(() => {
        const update = () => {
            const next = !navigator.onLine
            // Stamp the moment the connection drops, not every render: the
            // question the band answers is "how old is what I am looking at".
            if (next) setAsOf(newestDataAt(queryClient))
            setOffline(next)
        }
        update()
        window.addEventListener('online', update)
        window.addEventListener('offline', update)
        // Coming back to a suspended app (installed PWA, iOS tab) can restore
        // the connection without firing `online`; the visibility change is the
        // only signal, and without it a stale "Offline" band would sit on top
        // of data that is refreshing fine.
        document.addEventListener('visibilitychange', update)
        return () => {
            window.removeEventListener('online', update)
            window.removeEventListener('offline', update)
            document.removeEventListener('visibilitychange', update)
        }
    }, [queryClient])

    if (!offline) return null

    return (
        <div className="bg-[var(--status-pending)] fixed inset-x-0 top-0 z-50 flex flex-wrap items-center justify-center gap-x-2 px-4 py-2 text-center text-sm font-medium text-black">
            <span>
                Offline
                {asOf === null ? '' : ` — as of ${formatAbsolute(asOf)}`}. Changes
                fail until the connection returns.
            </span>
            <button
                type="button"
                onClick={() => {
                    void queryClient.refetchQueries({ type: 'active' })
                }}
                className="inline-flex min-h-8 items-center rounded-md px-2 py-0.5 underline underline-offset-2 max-md:min-h-11"
            >
                Retry
            </button>
        </div>
    )
}
