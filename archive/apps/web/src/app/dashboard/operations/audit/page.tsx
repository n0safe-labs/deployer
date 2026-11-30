import { PageFrame } from '@/components/dashboard'
import { page } from '@/lib/server/loader'
import { prefetchInfinite } from '@/lib/server/query'
import { AuthDashboardOperationsAudit } from '@/routes'

import {
    AUDIT_FRAME_DESCRIPTION,
    auditFilterInputFrom,
    auditInfiniteOptions,
} from './_utils/audit-query'
import { OperationsAuditView } from './audit-view'

/**
 * Operations → Audit log.
 *
 * The first page of the ledger is what the table paints. The loader reads the
 * validated search params, so a bookmarked `?q=…&from=…` hydrates the filtered
 * view instead of a skeleton over the unfiltered default (wave-4 03 D1).
 *
 * Session- and permission-scoped: `dashboard/layout.tsx` hydrates the session
 * per request, and `useCan('audit:read')` decides whether the filters and rows
 * render at all.
 */
export default AuthDashboardOperationsAudit.Route(
    page(
        {
            cache: { staleTime: 15_000 },
            fallback: (
                <PageFrame
                    template="list"
                    eyebrow="Operations"
                    title="Audit log"
                    description={AUDIT_FRAME_DESCRIPTION}
                    shape="table"
                    rows={8}
                    strip
                />
            ),
            loader: async ({ queryClient, props }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                await prefetchInfinite(
                    queryClient,
                    auditInfiniteOptions(
                        auditFilterInputFrom(props.searchParams)
                    )
                )
            },
        },
        (_props: typeof AuthDashboardOperationsAudit.$Infer.Props) => (
            <OperationsAuditView />
        )
    )
)
