import { clusterEndpoints } from '@/domains/cluster/endpoints'
import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { fleetEndpoints } from '@/domains/fleet/endpoints'
import { githubAppEndpoints } from '@/domains/github-apps/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { page } from '@/lib/server/loader'
import { AuthDashboard } from '@/routes'

import { DashboardOverviewView } from './dashboard-view'

import type { Metadata } from 'next'

/**
 * Dashboard overview.
 *
 * The command center reads the platform from several directions at once: the
 * cluster snapshot and its nodes, pending admissions, recent deployments, the
 * services the deployment rows name, the ingress/edge state, and — for the
 * onboarding checklist — whether a Git host is connected. Every one of those is
 * prefetched with the input its hook uses, so the verdict, vitals and lists
 * paint on the first frame.
 *
 * The live metrics stream and the cluster/node SSE streams are left to the
 * client: they are long-lived subscriptions, not first-paint reads.
 *
 * The session is NOT prefetched here: `dashboard/layout.tsx` already hydrates it
 * per request for the whole subtree, and doing it again would hit the auth API
 * twice.
 */
export default AuthDashboard.Route(
    page(
        {
            loader: async ({ queryClient }) => {
                // The client owns the error: a failed prefetch must not fail the
                // render — each card shows its own error state.
                await Promise.all([
                    queryClient
                        .query(
                            clusterEndpoints.getSnapshot.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            clusterEndpoints.listNodes.queryOptions({
                                input: { includeDown: true },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            fleetEndpoints.listAdmissionRequests.queryOptions({
                                input: { query: { status: 'pending' } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            deploymentEndpoints.list.queryOptions({
                                input: { query: { limit: 50, offset: 0 } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            projectEndpoints.list.queryOptions({
                                input: { query: { limit: 100, offset: 0 } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            serviceEndpoints.crud.list.queryOptions({
                                input: { query: { limit: 100, offset: 0 } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            reachabilityEndpoints.getIngress.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            githubAppEndpoints.list.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined),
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
