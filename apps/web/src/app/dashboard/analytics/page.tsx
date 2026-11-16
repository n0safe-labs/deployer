import { analyticsEndpoints } from '@/domains/analytics/endpoints'
import { page } from '@/lib/server/loader'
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
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render.
                await Promise.all(
                    [
                        queryClient
                            .query(
                                analyticsEndpoints.getApplicationMetrics.queryOptions(
                                    { input: { query: DEFAULT_QUERY } }
                                )
                            )
                            .catch(() => undefined),
                        queryClient
                            .query(
                                analyticsEndpoints.getDatabaseMetrics.queryOptions({
                                    input: { query: DEFAULT_QUERY },
                                })
                            )
                            .catch(() => undefined),
                        queryClient
                            .query(
                                analyticsEndpoints.listReports.queryOptions({
                                    input: { query: { limit: 20, offset: 0 } },
                                })
                            )
                            .catch(() => undefined),
                    ]
                )
            },
        },
        AnalyticsView
    )
)
