import { PageSkeleton } from '@/components/dashboard'
import { configSourceEndpoints } from '@/domains/config-source/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdConfigurationSource } from '@/routes'

import { DashboardProjectConfigurationSourceView } from './config-source-view'

/**
 * Project settings → configuration source.
 *
 * Three reads make the first paint: the repository/head/drift status, the
 * commit history, and the plan for the synced head. All three are prefetched
 * with the SAME options the client hooks use, so the surface repaints from the
 * hydrated cache instead of refetching.
 *
 * FEAT-160's procedures are not served yet. A failed prefetch is removed by
 * `prefetchAll`, the client retries, and the page renders its named gap state —
 * the loader never fakes a repository.
 */
export default AuthDashboardProjectsProjectIdConfigurationSource.Route(
    page(
        {
            cache: { staleTime: 0, gcTime: 5 * 60_000 },
            fallback: (
                <PageSkeleton
                    blocks={4}
                    withStrip={false}
                    label="Loading configuration source"
                />
            ),
            loader: async ({ queryClient, props }) => {
                const projectId = props.params.projectId
                await prefetchAll(queryClient, [
                    configSourceEndpoints.status.queryOptions({
                        input: { projectId },
                    }),
                    configSourceEndpoints.history.queryOptions({
                        input: { projectId, limit: 25 },
                    }),
                    configSourceEndpoints.plan.queryOptions({
                        input: { projectId },
                    }),
                ])
            },
        },
        (_props: {
            params: { projectId: string }
            searchParams: Record<string, never>
        }) => <DashboardProjectConfigurationSourceView />
    )
)
