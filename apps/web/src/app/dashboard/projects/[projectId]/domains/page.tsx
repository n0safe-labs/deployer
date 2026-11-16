import { domainEndpoints } from '@/domains/domain/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdDomains } from '@/routes'

import { ProjectDomainsView } from './domains-view'

/**
 * Project → Domains.
 *
 * The registered-domain list is the first paint, and the project name fills the
 * card description. Both are caller-scoped reads prefetched with the same
 * `queryOptions({ input })` the view's `useProjectDomains` / `useProject` use.
 */

export default AuthDashboardProjectsProjectIdDomains.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const projectId = props.params.projectId
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await Promise.all([
                    queryClient
                        .query(
                            projectEndpoints.findById.queryOptions({
                                input: { params: { id: projectId } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            domainEndpoints.listProjectDomains.queryOptions({
                                input: { params: { projectId } },
                            })
                        )
                        .catch(() => undefined),
                ])
            },
        },
        (_props: typeof AuthDashboardProjectsProjectIdDomains.$Infer.Props) => (
            <ProjectDomainsView />
        )
    )
)
