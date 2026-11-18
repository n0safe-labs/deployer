import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { dockerEndpoints } from '@/domains/docker/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import {
    filterProjectTopLevelServices,
    type ServiceHierarchyFields,
} from '@/domains/service/hierarchy'
import { page } from '@/lib/server/loader'
import { prefetchAll, prefetchAndGet } from '@/lib/server/query'
import { AuthDashboardProjectsProjectIdDependencies } from '@/routes'

import { ProjectDependenciesView } from './dependencies-view'

const CONTAINER_INPUT = {
    query: {
        limit: 500,
        offset: 0,
        filter: {},
    },
} as const

/**
 * Project → Dependencies.
 *
 * The graph's first paint needs the project, its top-level services, the declared
 * dependency edges of each of those services, the environment list, the
 * service×environment links and the local Docker containers (the "real state"
 * lanes). All are caller-scoped and prefetched with the same
 * `queryOptions({ input })` the view's hooks use; the per-service dependency
 * reads depend on the service list, so they run in a second wave.
 */

export default AuthDashboardProjectsProjectIdDependencies.Route(
    page(
        {
            cache: { staleTime: 10_000, gcTime: 5 * 60_000 },
            loader: async ({ queryClient, props }) => {
                const projectId = props.params.projectId
                // The client owns the error: a failed prefetch must not fail the
                // render — the page's own error state shows it.
                const services = await prefetchAndGet<{
                    data: ServiceHierarchyFields[]
                }>(
                    queryClient,
                    serviceEndpoints.crud.list.queryOptions({
                        input: {
                            query: {
                                filter: {
                                    projectId: {
                                        operator: 'eq',
                                        value: projectId,
                                    },
                                },
                                limit: 100,
                                offset: 0,
                            },
                        },
                    })
                )

                await prefetchAll(queryClient, [
                    projectEndpoints.findById.queryOptions({
                        input: { params: { id: projectId } },
                    }),
                    deploymentEndpoints.list.queryOptions({
                        input: {
                            query: {
                                filter: {
                                    projectId: {
                                        operator: 'eq',
                                        value: projectId,
                                    },
                                },
                                limit: 50,
                                offset: 0,
                            },
                        },
                    }),
                    dockerEndpoints.containers.list.queryOptions({
                        input: CONTAINER_INPUT,
                    }),
                    projectEndpoints.listEnvironments.queryOptions({
                        input: { params: { id: projectId }, query: {} },
                    }),
                    projectEndpoints.listServiceEnvironmentLinks.queryOptions({
                        input: { params: { id: projectId } },
                    }),
                ])

                // One edge read per top-level service, exactly the `useQueries`
                // pair `useProjectDetail` issues once the list lands.
                await prefetchAll(
                    queryClient,
                    filterProjectTopLevelServices(
                        services?.data ?? [],
                        projectId
                    ).map((service) =>
                        serviceEndpoints.dependencies.list.queryOptions({
                            input: { params: { id: service.id } },
                        })
                    )
                )
            },
        },
        (
            _props: typeof AuthDashboardProjectsProjectIdDependencies.$Infer.Props
        ) => <ProjectDependenciesView />
    )
)
