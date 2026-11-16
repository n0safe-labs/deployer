import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { hydratePrivateCached } from '@/lib/server/cache'
import { page } from '@/lib/server/loader'
import { projectById } from '@/lib/server/reads/projects'
import { AuthDashboardProjectsProjectId } from '@/routes'

import { DashboardProjectOverviewView } from './overview-view'

/**
 * Project overview.
 *
 * Four caller-scoped reads make the first paint: the project itself, its
 * top-level services, its environments and its latest deployments. Each is
 * prefetched with the same `queryOptions({ input })` the view's hooks use — the
 * service list is filtered to the project on the client, so its input is the
 * unfiltered window.
 *
 * Under `cacheComponents` the page is dynamic by default, so the loader runs per
 * request; only the CLIENT cache is fresh.
 */

export default AuthDashboardProjectsProjectId.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const projectId = props.params.projectId
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await Promise.all([
                    // Private-cached: the layout and the child pages read the
                    // same project in this request, and a shared `'use cache'`
                    // cannot (the oRPC link awaits cookies()).
                    hydratePrivateCached(
                        queryClient,
                        projectEndpoints.findById.queryOptions({
                            input: { params: { id: projectId } },
                        }).queryKey,
                        () => projectById(projectId)
                    ),
                    queryClient
                        .query(
                            serviceEndpoints.crud.list.queryOptions({
                                input: { query: { limit: 100, offset: 0 } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            projectEndpoints.listEnvironments.queryOptions({
                                input: { params: { id: projectId }, query: {} },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            deploymentEndpoints.list.queryOptions({
                                input: {
                                    query: {
                                        filter: {
                                            projectId: {
                                                operator: 'eq',
                                                value: projectId,
                                            },
                                        },
                                        limit: 50,
                                        offset: 0,
                                    },
                                },
                            })
                        )
                        .catch(() => undefined),
                ])
            },
        },
        (_props: typeof AuthDashboardProjectsProjectId.$Infer.Props) => (
            <DashboardProjectOverviewView />
        )
    )
)
