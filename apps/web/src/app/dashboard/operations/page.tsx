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
 * approvals, admissions, the newest failed deployment per service, silent nodes,
 * the edge and the mesh come back as one ordered list.
 *
 * The loader prefetches the state the URL actually asks for (`?state=` is now
 * declared in `route.info.ts`), with the exact input `useAttention(state)` builds,
 * so a bookmarked snoozed or dismissed view paints real rows instead of a
 * skeleton (wave-4/03 D7, acceptance 1). `?type=`, `?owner=` and `?sort=` are
 * client views of the same read.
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
                    shape="table"
                    rows={4}
                    description="Everything waiting on a human: approvals, capacity requests, failed rollouts, silent nodes and edge or mesh faults. Severity first, then age."
                />
            ),
            loader: async ({ queryClient, props }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetch(
                    queryClient,
                    attentionEndpoints.list.queryOptions({
                        input: { query: { state: props.searchParams.state } },
                    })
                )
            },
        },
        (_props: typeof AuthDashboardOperations.$Infer.Props) => (
            <OperationsInboxView />
        )
    )
)
