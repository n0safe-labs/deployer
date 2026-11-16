import { roleEndpoints } from '@/domains/roles/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardSettingsRoles } from '@/routes'

import { SettingsRolesView } from './roles-view'

/**
 * Settings → Roles.
 *
 * The catalogue is the page: prefetch it so the table paints with data instead
 * of four skeletons. The view's `useManagedRoles` keeps its own 60s freshness,
 * and reads the same `{ query: {} }` input, so it hits the hydrated entry.
 */
export const instant = false

export default AuthDashboardSettingsRoles.Route(
    page(
        {
            cache: { staleTime: 60_000 },
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetch(
                    queryClient,
                    roleEndpoints.list.queryOptions({
                        input: { query: {} },
                    })
                )
            },
        },
        (_props: typeof AuthDashboardSettingsRoles.$Infer.Props) => (
            <SettingsRolesView />
        )
    )
)
