import { PageFrame } from '@/components/dashboard'
import { analyticsEndpoints } from '@/domains/analytics/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { DashboardAnalytics } from '@/routes'

import { AnalyticsView } from './analytics-view'

/**
 * Analytics — the history reads (application/database series, reports) are
 * hydrated on the server for the default range, so the deployment cards do not
 * paint a skeleton while the client's first `useQuery` runs. The live readings
 * (real-time resources, deployment metrics, service health, usage) arrive over
 * their own SSE siblings and are not part of this cache.
 *
 * Everything here is scoped to the node serving the console, so the loader runs
 * per request and nothing is server-cached.
 */

const DEFAULT_QUERY = { timeRange: '1d', granularity: 'hour' } as const

export default DashboardAnalytics.Route(
    page<typeof DashboardAnalytics.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <PageFrame
                    eyebrow="Platform"
                    title="Analytics"
                    description="Live resource use on the node serving this console, service health, and deployment activity over the range you pick. Range and bucket size apply to the deployment cards."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render.
                await prefetchAll(queryClient, [
                    analyticsEndpoints.getApplicationMetrics.queryOptions({
                        input: { query: DEFAULT_QUERY },
                    }),
                    analyticsEndpoints.getDatabaseMetrics.queryOptions({
                        input: { query: DEFAULT_QUERY },
                    }),
                    analyticsEndpoints.listReports.queryOptions({
                        input: { query: { limit: 20, offset: 0 } },
                    }),
                ])
            },
        },
        () => <AnalyticsView />
    )
)
