'use client'

import { useDeferredBusy } from '@/components/dashboard/DeferredLoading'
import { PageError } from '@/components/dashboard/PageStates'
import { ContentReserve } from '@/components/dashboard/Skeletons'

import type { ReactNode } from 'react'

/**
 * One region's state body: a reserve at the height the content will take, or
 * the page's one error register. The chart and the health strip load
 * independently, so one failing never blanks the other; `register="blocked"`
 * keeps a region failure from being a second `alert` on a page that may raise
 * its own (`wave-4/27`).
 */
export function RegionBody({
    loading,
    error,
    onRetry,
    errorTitle,
    label,
    rows = 2,
    children,
}: {
    loading: boolean
    error: boolean
    onRetry: () => void
    errorTitle: string
    label: string
    /** Detail blocks to reserve. The chart is taller than the health strip. */
    rows?: number
    children: ReactNode
}) {
    const shown = useDeferredBusy(loading)
    if (loading)
        return (
            <div
                aria-hidden={!shown || undefined}
                className={shown ? 'opacity-100' : 'opacity-0'}
            >
                <ContentReserve
                    shape="detail"
                    count={rows}
                    label={label}
                />
            </div>
        )
    if (error)
        return (
            <PageError
                register="blocked"
                title={errorTitle}
                message="The analytics API did not answer for this region. Retry; if it keeps failing, check the API and its logs."
                onRetry={onRetry}
            />
        )
    return <>{children}</>
}
