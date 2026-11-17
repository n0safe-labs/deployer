import { PageFrame } from '@/components/dashboard'
import { attentionEndpoints } from '@/domains/attention/endpoints'
import { clusterEndpoints } from '@/domains/cluster/endpoints'
import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { githubAppEndpoints } from '@/domains/github-apps/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll } from '@/lib/server/query'
import { AuthDashboard } from '@/routes'

import { DashboardOverviewView } from './dashboard-view'

import type { Metadata } from 'next'

/**
 * Dashboard overview.
 *
 * The command center reads the platform from several directions at once: the
 * cluster snapshot and its nodes, pending admissions, recent deployments, the
 * services the deployment rows name, the ingress/edge state, the server's
 * attention queue, and — for the onboarding checklist — whether a Git host is
 * connected. Every one of those is prefetched with the input its hook uses, so
 * the verdict, queue and lists paint on the first frame.
 *
 * The live metrics stream and the cluster/node SSE streams are left to the
 * client: they are long-lived subscriptions, not first-paint reads.
 *
 * The page reads no session: the greeting is gone and every control that needs
 * a role reads it itself.
 */
export default AuthDashboard.Route(
    page(
        {
            fallback: (
                <PageFrame
                    eyebrow="Overview"
                    title="Command center"
                    description="The state of the platform, what needs you, and where to go next."
                />
            ),
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — each card shows its own error state.
                await prefetchAll(queryClient, [
                    attentionEndpoints.list.queryOptions({
                        input: { query: { state: 'open' } },
                    }),
                    clusterEndpoints.getSnapshot.queryOptions({
                        input: {},
                    }),
                    clusterEndpoints.listNodes.queryOptions({
                        input: { includeDown: true },
                    }),
                    fleetEndpoints.listAdmissionRequests.queryOptions({
                        input: { query: { status: 'pending' } },
                    }),
                    deploymentEndpoints.list.queryOptions({
                        input: { query: { limit: 50, offset: 0 } },
                    }),
                    projectEndpoints.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                    serviceEndpoints.crud.list.queryOptions({
                        input: { query: { limit: 100, offset: 0 } },
                    }),
                    reachabilityEndpoints.getIngress.queryOptions({
                        input: {},
                    }),
                    githubAppEndpoints.list.queryOptions({
                        input: {},
                    }),
                ])
            },
        },
        (_props: typeof AuthDashboard.$Infer.Props) => <DashboardOverviewView />
    )
)

export const metadata: Metadata = {
    title: 'Dashboard',
    description: 'Platform overview at a glance',
}
