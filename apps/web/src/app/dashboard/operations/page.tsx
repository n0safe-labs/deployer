import { PageFrame } from '@/components/dashboard'
import { attentionEndpoints } from '@/domains/attention/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardOperations } from '@/routes'

import { OperationsInboxView } from './inbox-view'

/**
 * Operations → Inbox.
 *
 * The queue is the BFF's derivation (`bff.attention.list`), not a client union:
 * approvals, admissions, the newest failed deployment per service, the edge and
 * the mesh come back as one ordered list. The loader prefetches the default
 * `state=open` view with the exact options `useAttention('open')` builds, so the
 * first paint is the real list; `?state=` and `?type=` are client-side filters of
 * that same read.
 *
 * Session-scoped: `dashboard/layout.tsx` hydrates the session per request for the
 * whole subtree, and the procedure reads the caller for the per-user watermark,
 * snooze and dismiss state.
 */
export default AuthDashboardOperations.Route(
    page(
        {
            cache: { staleTime: 15_000 },
            fallback: (
                <PageFrame
                    eyebrow="Operations"
                    title="Inbox"
                    description="Everything waiting on a human: approvals, capacity requests, failed rollouts and edge or mesh faults. Severity first, then age."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetch(
                    queryClient,
                    attentionEndpoints.list.queryOptions({
                        input: { query: { state: 'open' } },
                    })
                )
            },
        },
        (_props: typeof AuthDashboardOperations.$Infer.Props) => (
            <OperationsInboxView />
        )
    )
)
