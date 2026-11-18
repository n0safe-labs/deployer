import { PageBody } from '@/components/dashboard/PageBody'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { attentionEndpoints } from '@/domains/attention/endpoints'
import { clusterEndpoints } from '@/domains/cluster/endpoints'
import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboard } from '@/routes'

import { DashboardOverviewView } from './dashboard-view'

import type { Metadata } from 'next'

/**
 * Command center.
 *
 * Two reads block the first frame — the fleet (the verdict) and the open queue —
 * because they are what the band's level word and the queue paint. Everything
 * else (the cluster snapshot, the five newest deployments, ingress, the engine
 * snapshot, the first-run ticks) is a region that loads behind its own reserve,
 * so an unread one never blocks the level word.
 *
 * The fallback paints no page header: the state band is the first content, and a
 * header above it is exactly the 78 px of chrome the audit deleted.
 */
export default AuthDashboard.Route(
    page(
        {
            fallback: (
                <PageBody width="standard">
                    <h1 className="sr-only">Command center</h1>
                    <div aria-busy="true" aria-label="Reading platform state…">
                        <ContentReserve shape="detail" count={2} />
                    </div>
                </PageBody>
            ),
            loader: async ({ queryClient }) => {
                // Two BLOCKING reads, one budget word each (`wave-4/40` §3):
                // the verdict (fleet) and the queue (what needs you). Everything
                // else is a region — it hydrates when its own prefetch lands and
                // never holds the first frame.
                await prefetchAll(queryClient, [
                    attentionEndpoints.list.queryOptions({
                        input: { query: { state: 'open' } },
                    }),
                    clusterEndpoints.listNodes.queryOptions({
                        input: { includeDown: true },
                    }),
                ])
                // A failed prefetch must not fail the render: each region carries
                // its own error state and the band reports the source as unread.
                void prefetchAll(queryClient, [
                    clusterEndpoints.getSnapshot.queryOptions({ input: {} }),
                    deploymentEndpoints.list.queryOptions({
                        input: { query: { limit: 5, offset: 0 } },
                    }),
                ])
            },
        },
        (_props: typeof AuthDashboard.$Infer.Props) => <DashboardOverviewView />
    )
)

export const metadata: Metadata = {
    title: 'Command center',
    description: 'The state of the platform, what needs you, and where to go next.',
}
