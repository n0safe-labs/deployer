import { PageFrame } from '@/components/dashboard'
import { dnsProviderEndpoints } from '@/domains/dns-providers/endpoints'
import { githubAppEndpoints } from '@/domains/github-apps/endpoints'
import { gitlabAppEndpoints } from '@/domains/gitlab/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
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
 * per request for the whole subtree, which is what `useSettingsAreas` reads to
 * decide which areas this account may see.
 */
export default AuthDashboardSettings.Route(
    page(
        {
            fallback: (
                <PageFrame
                    eyebrow="Settings"
                    title="Settings"
                    description="Everything you can configure about your account, your team, your integrations and this node — and where to find the settings that live elsewhere."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the hub only drops that status line.
                await prefetchAll(queryClient, [
                    githubAppEndpoints.list.queryOptions({ input: {} }),
                    gitlabAppEndpoints.list.queryOptions({ input: {} }),
                    dnsProviderEndpoints.list.queryOptions({ input: {} }),
                ])
            },
        },
        (_props: typeof AuthDashboardSettings.$Infer.Props) => <SettingsView />
    )
)
