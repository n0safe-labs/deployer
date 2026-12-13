'use client'

import { usePathname } from 'next/navigation'
import { useEffect, useSyncExternalStore } from 'react'

import {
    IDLE_NAVIGATION_PROGRESS,
    completeNavigation,
    getNavigationProgress,
    subscribeNavigation,
} from '@/lib/nav/navigation-progress'

/**
 * A two-pixel bar at the very top of the viewport while an internal navigation is in flight.
 *
 * It is mounted once by the shell. The store starts it (see `lib/navigation-progress`), and this
 * component completes it whenever the pathname changes — which also covers back/forward and
 * redirects. The bar is purely decorative: `aria-hidden`, not focusable, no live region. The
 * route's `loading.tsx` is what announces the change.
 *
 * Completion is CSS only: the fill element is always in the DOM, hidden at `scaleX(0)` while a
 * navigation runs, and transitions to `scaleX(1)` with a fade when the store goes idle. Keeping
 * it mounted lets that 150 ms exit run without a React state machine, and the idle markup is the
 * same on the server and the client.
 */
export function NavigationProgress() {
    const pathname = usePathname()
    const { active } = useSyncExternalStore(
        subscribeNavigation,
        getNavigationProgress,
        () => IDLE_NAVIGATION_PROGRESS
    )

    useEffect(() => {
        completeNavigation()
    }, [pathname])

    return (
        <div
            aria-hidden="true"
            data-active={active ? '' : undefined}
            className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden"
        >
            <div className="navigation-progress-run bg-motion h-full" />
            <div className="navigation-progress-finish bg-motion h-full" />
        </div>
    )
}
