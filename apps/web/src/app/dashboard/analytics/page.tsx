import { Suspense } from 'react'

import { PageFrame } from '@/components/dashboard'
import { page } from '@/lib/server/loader'
import { DashboardAnalytics } from '@/routes'

import { AnalyticsView } from './analytics-view'

/**
 * Analytics — deployment history over a range and service health now.
 *
 * Both reads are SSE streams (`analyticsEndpoints.*Stream`), not request-time
 * reads: the server has nothing to prefetch and nothing is server-cached, so the
 * page is a client view under a sized frame. Range and bucket are client state.
 */

const DESCRIPTION =
    'Deployment activity over the range you pick, with the runs that caused each spike, and the current health of every service. The range applies to the activity chart.'

export default DashboardAnalytics.Route(
    page<typeof DashboardAnalytics.$Infer.Props>(
        {
            fallback: (
                <PageFrame
                    eyebrow="Platform"
                    title="Analytics"
                    description={DESCRIPTION}
                    shape="cards"
                />
            ),
        },
        () => (
            <Suspense
                fallback={
                    <PageFrame
                        eyebrow="Platform"
                        title="Analytics"
                        description={DESCRIPTION}
                        shape="cards"
                    />
                }
            >
                <AnalyticsView />
            </Suspense>
        )
    )
)
