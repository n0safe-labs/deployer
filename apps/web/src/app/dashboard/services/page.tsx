import { serviceEndpoints } from '@/domains/service/endpoints'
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
export const instant = false

export default AuthDashboardServices.Route(
    page(
        {
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetch(
                    queryClient,
                    serviceEndpoints.crud.list.queryOptions({
                        input: SERVICES_INPUT,
                    })
                )
            },
        },
        (_props: typeof AuthDashboardServices.$Infer.Props) => <ServicesView />
    )
)
