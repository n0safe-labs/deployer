import { PageFrame } from '@/components/dashboard'
import { bffEndpoints } from '@/domains/bff/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardServices } from '@/routes'

import { SERVICES_INPUT, ServicesView } from './services-view'

/**
 * Services list.
 *
 * The whole page gates on the service list — skeleton until it lands — so that
 * one read is prefetched, with the same input the view's `useServiceList` uses.
 * The project names and latest deployments only fill in columns and keep their
 * own loading states.
 */
export default AuthDashboardServices.Route(
    page(
        {
            fallback: (
                <PageFrame
                    eyebrow="Workloads"
                    title="Services"
                    description="Every service of every project, with whether it is switched on and how its latest deployment went. Open one to deploy, configure or read its logs."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetch(
                    queryClient,
                    bffEndpoints.listServices.queryOptions({
                        input: { query: SERVICES_INPUT },
                    })
                )
            },
        },
        (_props: typeof AuthDashboardServices.$Infer.Props) => <ServicesView />
    )
)
