import { dnsProviderEndpoints } from '@/domains/dns-providers/endpoints'
import { githubAppEndpoints } from '@/domains/github-apps/endpoints'
import { gitlabAppEndpoints } from '@/domains/gitlab/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboardSettings } from '@/routes'

import { SettingsView } from './settings-view'

/**
 * Settings hub.
 *
 * The page is navigation plus three status lines: whether GitHub, GitLab and a
 * DNS provider are connected. All three catalogues are prefetched with the same
 * `{ input: {} }` the summary hook reads, so the hub paints its real status
 * instead of "0 of N connected".
 *
 * The session is not prefetched here: `dashboard/layout.tsx` already hydrates it
 * per request for the whole subtree, which is what `useIsPlatformAdmin` reads.
 */
export default AuthDashboardSettings.Route(
    page(
        {
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the hub only drops that status line.
                await Promise.all([
                    queryClient
                        .query(githubAppEndpoints.list.queryOptions({ input: {} }))
                        .catch(() => undefined),
                    queryClient
                        .query(gitlabAppEndpoints.list.queryOptions({ input: {} }))
                        .catch(() => undefined),
                    queryClient
                        .query(
                            dnsProviderEndpoints.list.queryOptions({ input: {} })
                        )
                        .catch(() => undefined),
                ])
            },
        },
        (_props: typeof AuthDashboardSettings.$Infer.Props) => <SettingsView />
    )
)
