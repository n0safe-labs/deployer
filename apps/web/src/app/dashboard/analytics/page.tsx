import { PageFrame } from '@/components/dashboard'
import { page } from '@/lib/server/loader'
import { DashboardAnalytics } from '@/routes'

import { ANALYTICS_HEADER } from './_utils/header'
import { AnalyticsView } from './analytics-view'

/**
 * Analytics — deployment history over a range and service health now.
 *
 * Both reads are SSE streams (`analyticsEndpoints.*Stream`), not request-time
 * reads: the server has nothing to prefetch, so the page is a client view under
 * a sized frame. Range, compare and groupBy are client state in the URL.
 *
 * The fallback and the view share one header literal, so the title, the
 * description and the measure never change when the body lands.
 */

export default DashboardAnalytics.Route(
    page<typeof DashboardAnalytics.$Infer.Props>(
        {
            fallback: (
                <PageFrame {...ANALYTICS_HEADER} shape="detail" rows={2} />
            ),
        },
        () => <AnalyticsView />
    )
)
