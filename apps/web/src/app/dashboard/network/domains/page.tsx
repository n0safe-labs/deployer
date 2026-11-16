import { domainEndpoints } from '@/domains/domain/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { reachabilityEndpoints } from '@/domains/reachability/endpoints'
import { page } from '@/lib/server/loader'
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
            loader: async ({ queryClient }) => {
                const projects = await queryClient
                    .query(
                        projectEndpoints.list.queryOptions({
                            input: PROJECT_LIST_INPUT,
                        })
                    )
                    .catch(() => undefined)

                const projectIds = (projects?.data ?? []).map(
                    (project) => project.id
                )

                await Promise.all([
                    queryClient
                        .query(
                            reachabilityEndpoints.checkDomainGate.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            reachabilityEndpoints.getPublicIp.queryOptions({
                                input: {},
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            reachabilityEndpoints.getNodeNetworkConfig.queryOptions(
                                { input: { nodeId: undefined } }
                            )
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            reachabilityEndpoints.getPublicAccessPoint.queryOptions(
                                { input: {} }
                            )
                        )
                        .catch(() => undefined),
                    ...projectIds.map((projectId) =>
                        queryClient
                            .query(
                                domainEndpoints.listProjectDomains.queryOptions({
                                    input: { params: { projectId } },
                                })
                            )
                            .catch(() => undefined)
                    ),
                    ...projectIds.map((projectId) =>
                        queryClient
                            .query(
                                domainEndpoints.getAvailableDomainsForService.queryOptions(
                                    {
                                        input: {
                                            params: { projectId },
                                            query: {},
                                        },
                                    }
                                )
                            )
                            .catch(() => undefined)
                    ),
                ])
            },
        },
        DomainsView
    )
)
