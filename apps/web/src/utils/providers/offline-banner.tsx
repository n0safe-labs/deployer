'use client'

import { useEffect, useState } from 'react'

/**
 * A connection banner, not a retry policy.
 *
 * The dashboard is a remote control for a server: when the browser is offline
 * nothing can be loaded or changed, and a toast per failed query would be noise.
 * One persistent line explains the state; TanStack's `refetchOnReconnect` does
 * the recovery once the browser is back.
 */
export function OfflineBanner() {
    const [offline, setOffline] = useState(false)

    useEffect(() => {
        const update = () => {
            setOffline(!navigator.onLine)
        }
        update()
        window.addEventListener('online', update)
        window.addEventListener('offline', update)
        return () => {
            window.removeEventListener('online', update)
            window.removeEventListener('offline', update)
        }
    }, [])

    if (!offline) return null

    return (
        <div
            role="status"
            className="fixed inset-x-0 top-0 z-50 bg-amber-500 px-4 py-2 text-center text-sm font-medium text-black"
        >
            You are offline — showing the last data loaded. Changes will fail
            until the connection returns.
        </div>
    )
}
