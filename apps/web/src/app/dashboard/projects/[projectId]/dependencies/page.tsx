'use client'

import { TriangleAlert } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Card,
    CardContent,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { PageSkeleton } from '@/components/dashboard'
import { useDockerContainerList } from '@/domains/docker/hooks'
import {
    useProjectEnvironments,
    useProjectServiceEnvironmentLinks,
} from '@/domains/project/hooks'
import {
    AuthDashboardProjectsProjectIdDependencies,
    AuthDashboardProjectsProjectIdServicesServiceId,
} from '@/routes'
import { usePush } from '@/routes/hooks'

import {
    DependencyFilters,
    ModeToggle,
    type DependencyMode,
    type StatusFilter,
} from '../../_components/dependencies/DependencyFilters'
import { ServiceDependencyGraphPanel } from '../../_components/ServiceDependencyGraphPanel'
import { InlineError } from '../../_components/workload/WorkloadStates'
import { useProjectDetail } from '../_hooks/use-project-detail'
import { enabledEnvironmentNamesByService } from '../../_utils/environment-link'
import {
    deriveRealDependencies,
    filterGraphServices,
    findCycleParticipants,
    summarizeContainers,
} from '../_utils/dependency-topology'

import type { ServiceGraphNode } from '../../_components/dependency-graph/graph-types'

/**
 * Dependencies tab — two views of the service topology:
 * - **Expected**: the declared `serviceDependencies` graph (config), one lane
 *   per environment the service is actually linked to.
 * - **Real state**: derived from this project's Docker containers on the local
 *   engine; two services are "connected" when a container of each shares a
 *   Docker network. Scope is this host only, not the fleet.
 * Both share the same filters (environment, service search, status).
 */
function ProjectDependenciesPage() {
    const {
        projectId,
        localServices,
        subServiceNodes,
        dependencies,
        isLoading,
        error,
        refetch,
    } = useProjectDetail()
    const containersQuery = useDockerContainerList({
        query: { limit: 500, offset: 0 },
    })
    const environmentsQuery = useProjectEnvironments(projectId)
    const environmentLinksQuery = useProjectServiceEnvironmentLinks(projectId)
    const pushService = usePush(AuthDashboardProjectsProjectIdServicesServiceId)

    const handleServiceClick = useCallback(
        (serviceId: string) => {
            pushService({ projectId, serviceId })
        },
        [pushService, projectId]
    )

    const [mode, setMode] = useState<DependencyMode>('expected')
    const [environment, setEnvironment] = useState('all')
    const [search, setSearch] = useState('')
    const [status, setStatus] = useState<StatusFilter>('all')

    // Top-level services PLUS every sub-service discovered through the
    // namespace-aware dependencies responses (a service is a namespace for
    // everything below it). Sub-services nest under their parent in the graph.
    // The API reports no lifecycle status for sub-services, so say "unknown"
    // rather than inventing "active".
    const graphServices = useMemo<ServiceGraphNode[]>(
        () => [
            ...localServices.map((s) => ({
                id: s.id,
                name: s.name,
                type: s.type,
                projectId: s.projectId,
                isActive: s.isActive,
                status: s.isActive ? 'active' : 'inactive',
                parentId: null,
            })),
            ...subServiceNodes.map((s) => ({
                id: s.id,
                name: s.name,
                type: s.type,
                projectId,
                isActive: true,
                status: 'unknown',
                parentId: s.parentId,
            })),
        ],
        [localServices, subServiceNodes, projectId]
    )

    // Membership comes from the real `service_environments` links: a service
    // with no link for an environment is simply absent from that lane. Building
    // the services × ENV_NAMES cross-product here was the fake this replaces.
    const graphServiceEnvironments = useMemo(
        () =>
            enabledEnvironmentNamesByService(environmentLinksQuery.data?.links),
        [environmentLinksQuery.data]
    )

    // Lane order is the project's own (free-form) environment list.
    const environmentOrder = useMemo(
        () =>
            (environmentsQuery.data?.environments ?? []).map((env) => env.name),
        [environmentsQuery.data]
    )

    const expectedDependencies = dependencies

    const cycles = useMemo(
        () => findCycleParticipants(graphServices, expectedDependencies),
        [graphServices, expectedDependencies]
    )

    const containers = useMemo(
        () => containersQuery.data?.data ?? [],
        [containersQuery.data]
    )
    const realDependencies = useMemo(
        () => deriveRealDependencies(containers),
        [containers]
    )
    const realSummary = useMemo(
        () =>
            summarizeContainers(
                containers,
                new Set(graphServices.map((s) => s.id))
            ),
        [containers, graphServices]
    )

    const filteredServices = useMemo(() => {
        const byStatus = filterGraphServices(graphServices, { search, status })
        return environment === 'all'
            ? byStatus
            : byStatus.filter((s) =>
                  graphServiceEnvironments[s.id]?.includes(environment)
              )
    }, [environment, graphServiceEnvironments, graphServices, search, status])

    // Only keep dependencies whose endpoints are still visible.
    const filteredDependencies = useMemo(() => {
        const visibleIds = new Set(filteredServices.map((s) => s.id))
        return (
            mode === 'expected' ? expectedDependencies : realDependencies
        ).filter(
            (d) =>
                visibleIds.has(d.serviceId) &&
                visibleIds.has(d.dependsOnServiceId)
        )
    }, [mode, expectedDependencies, realDependencies, filteredServices])

    if (
        isLoading ||
        environmentLinksQuery.isLoading ||
        environmentsQuery.isLoading
    )
        return (
            <PageSkeleton
                blocks={1}
                withStrip={false}
                label="Loading dependencies"
            />
        )
    const loadError =
        error ?? environmentLinksQuery.error ?? environmentsQuery.error
    if (loadError)
        return (
            <InlineError
                title="Could not load dependencies"
                error={loadError}
                onRetry={() => {
                    void refetch()
                    void environmentLinksQuery.refetch()
                    void environmentsQuery.refetch()
                }}
            />
        )

    return (
        <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
                <div>
                    <CardTitle className="text-base">
                        Service dependencies
                    </CardTitle>
                    <p className="text-muted-foreground text-sm">
                        Deploy order between services: a service waits for what
                        it depends on, and cascade deploys follow these links.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {mode === 'real' ? (
                        <Badge
                            variant="outline"
                            title="Derived from the Docker engine on this host: two services are connected when their containers share a Docker network. Cross-node (fleet-wide) topology is not available yet."
                        >
                            Local engine network
                        </Badge>
                    ) : null}
                    <ModeToggle mode={mode} onChange={setMode} />
                </div>
            </CardHeader>

            <CardContent className="space-y-3">
                <DependencyFilters
                    search={search}
                    onSearch={setSearch}
                    environment={environment}
                    onEnvironment={setEnvironment}
                    status={status}
                    onStatus={setStatus}
                    environments={environmentOrder}
                    visibleCount={filteredServices.length}
                    totalCount={graphServices.length}
                    containerSummary={
                        mode === 'real'
                            ? containersQuery.isLoading
                                ? null
                                : realSummary
                            : undefined
                    }
                />

                {mode === 'real' && containersQuery.error ? (
                    <InlineError
                        title="Could not load containers"
                        error={containersQuery.error}
                        onRetry={() => {
                            void containersQuery.refetch()
                        }}
                    />
                ) : null}

                {mode === 'expected' && cycles.length > 0 ? (
                    <Alert
                        variant="destructive"
                        className="border-destructive/40"
                    >
                        <TriangleAlert className="size-4" />
                        <AlertTitle>Dependency cycle detected</AlertTitle>
                        <AlertDescription>
                            {cycles.length} service
                            {cycles.length === 1 ? '' : 's'} participate in a
                            circular dependency (or depend on a cycle):{' '}
                            <strong>
                                {cycles.map((c) => c.name).join(', ')}
                            </strong>
                            . Deploy ordering and readiness gating cannot
                            resolve a cycle — review these edges.
                        </AlertDescription>
                    </Alert>
                ) : null}

                {mode === 'real' &&
                filteredDependencies.length === 0 &&
                !containersQuery.isLoading &&
                !containersQuery.error ? (
                    <p role="status" className="text-muted-foreground text-sm">
                        No shared-network connections detected between running
                        services on this host’s Docker engine. Deploy and start
                        services on a common network to see them here.
                    </p>
                ) : null}

                <ServiceDependencyGraphPanel
                    services={filteredServices}
                    dependencies={filteredDependencies}
                    serviceEnvironments={graphServiceEnvironments}
                    environmentOrder={environmentOrder}
                    selectedEnvironment={environment}
                    onServiceClick={handleServiceClick}
                    title={
                        mode === 'expected'
                            ? 'Expected dependency topology'
                            : 'Real runtime topology'
                    }
                    description={
                        mode === 'expected'
                            ? 'Declared dependency links, lane by linked environment (deploy order + readiness gating). Sub-services nest inside their parent.'
                            : 'Containers sharing a Docker network on the local engine (this host only) — not fleet-wide.'
                    }
                />
            </CardContent>
        </Card>
    )
}

export default AuthDashboardProjectsProjectIdDependencies.Route(
    ProjectDependenciesPage
)
