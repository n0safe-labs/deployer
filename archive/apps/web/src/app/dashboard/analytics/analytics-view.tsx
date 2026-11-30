import { Suspense } from 'react'

import { PageFrame } from '@/components/dashboard'

import { ANALYTICS_HEADER } from './_utils/header'
import { AnalyticsViewClient } from './analytics-view-client'

/**
 * The only Suspense boundary above `useSearchParams`, and it paints the frame
 * the route fallback already sized — one header, same measure, no header bones.
 * The client owns the header actions because range/compare/groupBy live in the
 * URL, so they cannot be rendered before the boundary resolves.
 */
export function AnalyticsView() {
    return (
        <Suspense
            fallback={
                <PageFrame {...ANALYTICS_HEADER} shape="detail" rows={2} />
            }
        >
            <AnalyticsViewClient />
        </Suspense>
    )
}
