import { ContentReserve } from '@/components/dashboard/Skeletons'
import { projectEndpoints } from '@/domains/project/endpoints'
import { hydratePrivateCached } from '@/lib/server/cache'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { projectById } from '@/lib/server/reads/projects'
import { AuthDashboardProjectsProjectId } from '@/routes'

import { DashboardProjectOverviewView } from './overview-view'

/**
 * Project overview.
 *
 * Two reads block the first paint, both for the shell above the view: the project
 * (identity, `_count`, latest run) and its environments (the `(paused)` marker in
 * the fact line). The view's own two blocks — the service list and the run window
 * — load behind their reserves, so the title and fact line are on screen before
 * they answer (AUDIT §4.10: overview ≤2 blocking reads).
 *
 * The project read is private-cached because the layout and every child page read
 * the same record in this request; a shared `'use cache'` cannot, since the oRPC
 * link awaits `cookies()`.
 *
 * Under `cacheComponents` the page is dynamic by default, so the loader runs per
 * request; only the CLIENT cache is fresh.
 */
export default AuthDashboardProjectsProjectId.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <ContentReserve
                    shape="detail"
                    count={2}
                    label="Loading project…"
                />
            ),
            loader: async ({ queryClient, props }) => {
                const projectId = props.params.projectId
                // The client owns the error: a failed prefetch must not fail the
                // render — the shell's own error state shows it.
                await Promise.all([
                    hydratePrivateCached(
                        queryClient,
                        projectEndpoints.findById.queryOptions({
                            input: { params: { id: projectId } },
                        }).queryKey,
                        () => projectById(projectId)
                    ),
                    prefetch(
                        queryClient,
                        projectEndpoints.listEnvironments.queryOptions({
                            input: { params: { id: projectId }, query: {} },
                        })
                    ),
                ])
            },
        },
        (_props: typeof AuthDashboardProjectsProjectId.$Infer.Props) => (
            <DashboardProjectOverviewView />
        )
    )
)
