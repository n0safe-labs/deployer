import { PageFrame } from '@/components/dashboard'
import { roleEndpoints } from '@/domains/roles/endpoints'
import { pageMetadata } from '@/lib/page-metadata'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardSettingsRoles } from '@/routes'

import { SettingsRolesView } from './roles-view'

export const metadata = pageMetadata(
    'Roles',
    'What each platform role can do, and the custom roles narrowed from them'
)

/**
 * Settings → Roles.
 *
 * The catalogue is the page: prefetch it so the table paints with data instead
 * of four skeletons. The view's `useManagedRoles` keeps its own 60s freshness,
 * and reads the same `{ query: {} }` input, so it hits the hydrated entry.
 */
export default AuthDashboardSettingsRoles.Route(
    page(
        {
            cache: { staleTime: 60_000 },
            fallback: (
                <PageFrame
                    eyebrow="Settings"
                    title="Roles"
                    description="What each platform role can do. Built-in roles come from the code and change by re-seeding; custom roles are editable here and can only be narrower than the editor."
                />
            ),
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
