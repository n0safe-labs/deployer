import { PageSkeleton } from '@/components/dashboard'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdConfigurationSource } from '@/routes'

import { DashboardProjectConfigurationSourceView } from './config-source-view'
import { configRepoEndpoints } from './_utils/config-repo-client'

/**
 * Project settings → configuration source.
 *
 * Three reads make the first paint: the repository/head status, the applied
 * revision history, and the plan for the head. All three are prefetched with
 * the SAME options the client hooks use, so the surface repaints from the
 * hydrated cache instead of refetching.
 *
 * The config-repository surface is repo-wide (`configRepo.*`); this page
 * renders this project's slice. A failed prefetch is removed by `prefetchAll`,
 * the client retries, and the page renders its named gap state — the loader
 * never fakes a repository.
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
            loader: async ({ queryClient }) => {
                await prefetchAll(queryClient, [
                    configRepoEndpoints.configRepo.status.queryOptions({
                        input: {},
                    }),
                    configRepoEndpoints.configRepo.history.queryOptions({
                        input: { limit: 25 },
                    }),
                    configRepoEndpoints.configRepo.plan.queryOptions({
                        input: {},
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
