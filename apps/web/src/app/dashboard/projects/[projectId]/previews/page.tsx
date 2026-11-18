import { previewEndpoints } from '@/domains/previews/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdPreviews } from '@/routes'

import { DashboardProjectPreviewsView } from './previews-view'

/**
 * Project → Previews (WEB-048 / PROJ-073).
 *
 * One page for every preview of the project: TTL, PR link, the runtime resource
 * behind it, and extend/destroy. The row is the real `preview_environments`
 * read model, not a deployment guess.
 *
 * GAP(preview-run): the API has no procedure to CREATE/run a preview on demand
 * (a sibling agent is adding the preview RUN contract). Until it lands this
 * screen lists, extends and destroys what the webhook provisioned — it never
 * invents a preview or a URL.
 */
export default AuthDashboardProjectsProjectIdPreviews.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const projectId = props.params.projectId
                // The view owns the error state: a failed prefetch must not fail
                // the render.
                await prefetchAll(queryClient, [
                    previewEndpoints.listProject.queryOptions({
                        input: { params: { projectId } },
                    }),
                ])
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdPreviews.$Infer.Props
        ) => <DashboardProjectPreviewsView />
    )
)
