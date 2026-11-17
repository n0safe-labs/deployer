import { PageFrame } from '@/components/dashboard'
import { auditEndpoints } from '@/domains/audit/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchInfinite } from '@/lib/server/query'
import { AuthDashboardOperationsAudit } from '@/routes'

import { OperationsAuditView } from './audit-view'

/**
 * Operations → Audit log.
 *
 * The first page of the log is what the table paints; prefetch it through
 * `infiniteQuery` with the same `infiniteOptions` the view's `useAuditEvents`
 * builds (unfiltered, limit 50). The cursor key is the input at
 * `initialPageParam` (`beforeId` absent), so the client reads the hydrated page
 * and pages older ones itself.
 *
 * Session- and permission-scoped: `dashboard/layout.tsx` hydrates the session
 * per request for the whole subtree, and `useCan('audit:read')` reads it to
 * decide whether the filters and rows render at all.
 */
export default AuthDashboardOperationsAudit.Route(
    page(
        {
            cache: { staleTime: 15_000 },
            fallback: (
                <PageFrame
                    eyebrow="Operations"
                    title="Audit log"
                    description="Every authentication and administration action the platform recorded: who did it, to whom, from where. Newest first."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetchInfinite(queryClient, {
                    ...auditEndpoints.list.infiniteOptions({
                        input: (beforeId: number | undefined) => ({
                            query: {
                                limit: 50,
                                ...(beforeId === undefined ? {} : { beforeId }),
                            },
                        }),
                        initialPageParam: undefined as number | undefined,
                        getNextPageParam: (last) =>
                            last.meta.hasMore
                                ? (last.data.at(-1)?.id ?? undefined)
                                : undefined,
                    }),
                    pages: 1,
                })
            },
        },
        (_props: typeof AuthDashboardOperationsAudit.$Infer.Props) => (
            <OperationsAuditView />
        )
    )
)
