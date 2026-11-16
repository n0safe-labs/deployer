import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardProjectsProjectIdSecrets } from '@/routes'

import { DashboardProjectSecretsView } from './secrets-view'

/**
 * Project → Secrets.
 *
 * The service list is the surface's first paint: prefetching it on the server
 * means the references render immediately, and the client's `useServiceList()`
 * repaints from the hydrated cache (same query options, same key).
 *
 * Authenticated, per-user data: the response must not be cached by the browser
 * or an intermediary, so the route is dynamic and only the CLIENT cache is
 * fresh.
 */
export const dynamic = 'force-dynamic'

export default AuthDashboardProjectsProjectIdSecrets.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient }) => {
                // Same input as `useServiceList` in the view: a different key
                // would hydrate nothing and fetch twice.
                await queryClient
                    .query(
                        serviceEndpoints.crud.list.queryOptions({
                            input: { query: { limit: 100, offset: 0 } },
                        })
                    )
                    .catch(() => undefined)
            },
        },
        (_props: {
            params: { projectId: string }
            searchParams: Record<string, never>
        }) => <DashboardProjectSecretsView />
    )
)
