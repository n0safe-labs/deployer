import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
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
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await queryClient
                    .query(
                        serviceEndpoints.crud.list.queryOptions({
                            input: SERVICES_INPUT,
                        })
                    )
                    .catch(() => undefined)
            },
        },
        (_props: typeof AuthDashboardServices.$Infer.Props) => <ServicesView />
    )
)
