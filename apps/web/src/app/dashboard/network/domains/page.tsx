import { PageFrame } from '@/components/dashboard'
import { domainEndpoints } from '@/domains/domain/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { page } from '@/lib/server/loader'
import { prefetchAll, prefetchAndGet } from '@/lib/server/query'
import { AuthDashboardNetworkDomains } from '@/routes'

import { DomainsView } from './domains-view'

/**
 * Domains — the project list is read first, then one domains and one bindings
 * query per project, because those queries are keyed by project id. Prefetching
 * them here means the inventory is on screen at first paint instead of resolving
 * project by project.
 *
 * Also prefetched: the public-edge gate and the address sources
 * (`useDomainReachability` reads the public IP, this node's network config and
 * the public access point). The access-point WATCH stream is SSE, skipped.
 *
 * Every read is caller/project scoped, so nothing is server-cached.
 */

const PROJECT_LIST_INPUT = { query: { limit: 100, offset: 0 } } as const

export default AuthDashboardNetworkDomains.Route(
    page<typeof AuthDashboardNetworkDomains.$Infer.Props>(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            fallback: (
                <PageFrame
                    eyebrow="Network"
                    title="Domains"
                    description="Every custom domain across your projects: ownership, bindings, reachability and the next step. Certificate state is on the Certificates page; redirect rules are not exposed by the API."
                />
            ),
            loader: async ({ queryClient }) => {
                const projects = await prefetchAndGet<{
                    data: { id: string }[]
                }>(
                    queryClient,
                    projectEndpoints.list.queryOptions({
                        input: PROJECT_LIST_INPUT,
                    })
                )

                const projectIds = (projects?.data ?? []).map(
                    (project) => project.id
                )

                await prefetchAll(queryClient, [
                    reachabilityEndpoints.checkDomainGate.queryOptions({
                        input: {},
                    }),
                    reachabilityEndpoints.getPublicIp.queryOptions({
                        input: {},
                    }),
                    reachabilityEndpoints.getNodeNetworkConfig.queryOptions({
                        input: { nodeId: undefined },
                    }),
                    reachabilityEndpoints.getPublicAccessPoint.queryOptions({
                        input: {},
                    }),
                    ...projectIds.map((projectId) =>
                        domainEndpoints.listProjectDomains.queryOptions({
                            input: { params: { projectId } },
                        })
                    ),
                    ...projectIds.map((projectId) =>
                        domainEndpoints.getAvailableDomainsForService.queryOptions(
                            {
                                input: {
                                    params: { projectId },
                                    query: {},
                                },
                            }
                        )
                    ),
                ])
            },
        },
        () => <DomainsView />
    )
)
