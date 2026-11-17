import { PageFrame } from '@/components/dashboard'
import { gitlabAppEndpoints } from '@/domains/gitlab/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardAdminProvidersCodeGitlab } from '@/routes'

import { GitlabIntegrationView } from './gitlab-view'

/**
 * GitLab integration.
 *
 * The account list is this page's first paint: prefetching it on the server
 * means the operator sees the real accounts instead of a skeleton, and the
 * client's `useGitlabApps()` repaints from the hydrated cache (same query
 * options, same key).
 */
export default AuthDashboardAdminProvidersCodeGitlab.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <PageFrame
                    eyebrow="Settings › Integrations"
                    title="GitLab"
                    description="Deploy services from GitLab.com or a self-hosted GitLab. An account is an instance URL plus an access token; the token is encrypted at rest."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error boundary shows it.
                await prefetch(
                    queryClient,
                    gitlabAppEndpoints.list.queryOptions({ input: {} })
                )
            },
        },
        (_props: typeof AuthDashboardAdminProvidersCodeGitlab.$Infer.Props) => (
            <GitlabIntegrationView />
        )
    )
)
