import { deploymentEndpoints } from '@/domains/deployment/endpoints'
import { dockerEndpoints } from '@/domains/docker/endpoints'
import { projectEndpoints } from '@/domains/project/endpoints'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { filterProjectTopLevelServices } from '@/domains/service/hierarchy'
import { page } from '@/lib/server/loader'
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
                const services = await queryClient
                    .query(
                        serviceEndpoints.crud.list.queryOptions({
                            input: { query: { limit: 100, offset: 0 } },
                        })
                    )
                    .catch(() => undefined)

                await Promise.all([
                    queryClient
                        .query(
                            projectEndpoints.findById.queryOptions({
                                input: { params: { id: projectId } },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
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
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            dockerEndpoints.containers.list.queryOptions({
                                input: CONTAINER_INPUT,
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            projectEndpoints.listEnvironments.queryOptions({
                                input: { params: { id: projectId }, query: {} },
                            })
                        )
                        .catch(() => undefined),
                    queryClient
                        .query(
                            projectEndpoints.listServiceEnvironmentLinks.queryOptions(
                                {
                                    input: { params: { id: projectId } },
                                }
                            )
                        )
                        .catch(() => undefined),
                ])

                // One edge read per top-level service, exactly the `useQueries`
                // pair `useProjectDetail` issues once the list lands.
                await Promise.all(
                    filterProjectTopLevelServices(
                        services?.data ?? [],
                        projectId
                    ).map((service) =>
                        queryClient
                            .query(
                                serviceEndpoints.dependencies.list.queryOptions({
                                    input: { params: { id: service.id } },
                                })
                            )
                            .catch(() => undefined)
                    )
                )
            },
        },
        (_props: typeof AuthDashboardProjectsProjectIdDependencies.$Infer.Props) => (
            <ProjectDependenciesView />
        )
    )
)
