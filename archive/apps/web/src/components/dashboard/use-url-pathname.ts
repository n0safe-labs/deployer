'use client'

import { useSyncExternalStore } from 'react'

/**
 * The current pathname without `next/navigation`'s `usePathname()`.
 *
 * Under `cacheComponents` a client component that calls `usePathname()` outside
 * a `<Suspense>` turns its route into a `CLIENT_HOOK_DYNAMIC` diagnostic. This
 * snapshot is `''` on the server and reads the browser address on the client;
 * consumers remount per navigation, so the value is current when it matters and
 * the static shell keeps prerendering.
 */
export function useUrlPathname(): string {
    return useSyncExternalStore(
        subscribe,
        () => window.location.pathname,
        () => ''
    )
}

function subscribe(): () => void {
    return () => {
        // Nothing to unsubscribe: navigation remounts the consumer.
    }
}
