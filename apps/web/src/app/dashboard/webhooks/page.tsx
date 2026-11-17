import { PageFrame } from '@/components/dashboard'
import { projectEndpoints } from '@/domains/project/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardWebhooks } from '@/routes'

import { WebhooksView } from './webhooks-view'

/**
 * Webhooks & CI/CD (WEB-085).
 *
 * The project list is the page's first read: it decides which project's rules
 * and webhook secret are shown. The rules read is client-only because the
 * selected project is UI state, so it is not prefetched — see
 * docs/architecture/16-web-data.md §16.5.
 */
export default AuthDashboardWebhooks.Route(
    page(
        {
            fallback: (
                <PageFrame
                    eyebrow="Settings"
                    title="Webhooks & CI/CD"
                    description="How provider events reach the platform, what they deploy, and the credentials a CI job uses."
                />
            ),
            loader: async ({ queryClient }) => {
                await prefetch(
                    queryClient,
                    projectEndpoints.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    })
                )
            },
        },
        (_props: typeof AuthDashboardWebhooks.$Infer.Props) => <WebhooksView />
    )
)
