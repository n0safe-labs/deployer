import { Suspense } from 'react'

import { AnalyticsViewClient } from './analytics-view-client'

/**
 * The client view reads `?range=`, so the Suspense boundary sits directly above
 * it. This file is a server component: the boundary is part of the server tree,
 * not something the page wrapper has to hoist.
 */
export function AnalyticsView() {
    return (
        <Suspense fallback={null}>
            <AnalyticsViewClient />
        </Suspense>
    )
}
