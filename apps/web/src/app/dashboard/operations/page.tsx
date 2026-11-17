import { PageFrame } from '@/components/dashboard'
import { approvalEndpoints } from '@/domains/approvals/endpoints'
import { page } from '@/lib/server/loader'
import { prefetch } from '@/lib/server/query'
import { AuthDashboardOperations } from '@/routes'

import { OperationsInboxView } from './approvals-view'

/**
 * Operations → Inbox (v1).
 *
 * One queue of decisions. Approvals are the only source with an API today, so
 * the inbox renders them; admissions and alerts join when their read procedures
 * exist. `?type=approval` (the redirect target of the deleted settings route) is
 * accepted and renders the same list.
 *
 * The pending queue is prefetched with the same input the view's
 * `usePendingApprovals` uses (`status=pending`, limit 50), so the list paints
 * instead of three skeletons.
 *
 * Session- and permission-scoped: `dashboard/layout.tsx` hydrates the session
 * per request for the whole subtree, and `useCan('approval:read')` reads it to
 * decide between the queue and the "not for this account" notice.
 */
export default AuthDashboardOperations.Route(
    page(
        {
            cache: { staleTime: 15_000 },
            fallback: (
                <PageFrame
                    eyebrow="Operations"
                    title="Inbox"
                    description="Actions somebody could not do alone, waiting for a second person. An approval is bound to the exact action shown; it is single-use and expires on its own."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetch(
                    queryClient,
                    approvalEndpoints.list.queryOptions({
                        input: { query: { status: 'pending', limit: 50 } },
                    })
                )
            },
        },
        (_props: typeof AuthDashboardOperations.$Infer.Props) => (
            <OperationsInboxView />
        )
    )
)
