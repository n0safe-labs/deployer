'use client'

import { useCallback, useMemo } from 'react'
import { useQueries } from '@tanstack/react-query'
import {
    Background,
    BackgroundVariant,
    Controls,
    Handle,
    MiniMap,
    Position,
    ReactFlow,
    type NodeMouseHandler,
    type NodeProps,
} from '@xyflow/react'
import '@/assets/css/xyflow.css'
import { AlertCircle, GitBranch, Link2, FolderTree, Layers } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { StatusBadge, statusMeta } from '@/components/dashboard'
import { serviceEndpoints } from '@/domains/service/endpoints'
import { cn } from '@/lib/utils'

import { buildGraph } from './dependency-graph/build-graph'
import { getColorForEnvironment } from './dependency-graph/graph-env'

export interface ServiceGraphNode {
    id: string
    name: string
    type: string
    projectId: string
    isActive: boolean
    /** Non-null when this service is a sub-service of another (hierarchy). */
    parentId?: string | null
    status?: string
}

interface DependencyRecord {
    id: string
    serviceId: string
    dependsOnServiceId: string
    isRequired: boolean
    enabledIn?: string[]
}

export interface ServiceGraphDependency {
    id: string
    serviceId: string
    dependsOnServiceId: string
    isRequired?: boolean
    enabledIn?: string[]
}

export interface ServiceGraphDependencyRoute {
    dependencyId: string
    sourceScope: string
    targetScope: string
}

interface ServiceNodeData {
    service: ServiceGraphNode
    dependencies: number
    dependents: number
    environment: string
    onNavigate?: (serviceId: string) => void
}

interface EnvironmentGroupNodeData {
    environment: string
    serviceCount: number
    linkCount: number
}

interface SubserviceGroupNodeData {
    service: ServiceGraphNode
    childCount: number
    environment: string
}

/** Status-aware node card — status badge replaces the plain active/inactive. */
function ServiceNode({ data }: NodeProps) {
    const nodeData = data as unknown as ServiceNodeData
    const projectIdLabel = nodeData.service.projectId.slice(0, 8)
    const status =
        nodeData.service.status ??
        (nodeData.service.isActive ? 'active' : 'inactive')
    const isSubService = Boolean(nodeData.service.parentId)

    return (
        <div className="relative w-56">
            <Handle
                type="target"
                position={Position.Left}
                className="bg-primary/70! h-2.5! w-2.5! border-0!"
            />
            <Handle
                type="source"
                position={Position.Right}
                className="bg-primary/70! h-2.5! w-2.5! border-0!"
            />

            <Card
                className={cn(
                    'border-border/70 bg-card/85 hover:border-primary/35 shadow-md backdrop-blur-xl transition-all hover:shadow-lg',
                    isSubService && 'border-dashed'
                )}
            >
                <CardHeader className="space-y-2 pb-2">
                    <div className="flex items-center justify-between gap-2">
                        <CardTitle className="truncate text-sm font-semibold">
                            {nodeData.service.name}
                        </CardTitle>
                        <StatusBadge status={status} showDot />
                    </div>
                    <CardDescription className="text-xs">
                        type:{' '}
                        <span className="text-foreground font-medium">
                            {nodeData.service.type}
                        </span>
                        {isSubService ? (
                            <span className="text-muted-foreground">
                                {' '}
                                · sub-service
                            </span>
                        ) : null}
                    </CardDescription>
                </CardHeader>

                <CardContent className="space-y-2 pt-0 text-xs">
                    <div className="border-border/60 bg-muted/35 flex items-center justify-between rounded-md border px-2 py-1.5">
                        <span className="text-muted-foreground">project</span>
                        <span className="text-foreground font-mono text-[11px]">
                            {projectIdLabel}
                        </span>
                    </div>

                    <div className="border-border/60 bg-muted/35 flex items-center justify-between rounded-md border px-2 py-1.5">
                        <span className="text-muted-foreground">environment</span>
                        <span className="text-foreground font-mono text-[11px]">
                            {nodeData.environment}
                        </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                        <div className="border-border/60 bg-muted/25 rounded-md border px-2 py-1.5">
                            <p className="text-muted-foreground text-[10px] tracking-wide uppercase">
                                depends on
                            </p>
                            <p className="text-sm font-semibold">
                                {nodeData.dependencies}
                            </p>
                        </div>
                        <div className="border-border/60 bg-muted/25 rounded-md border px-2 py-1.5">
                            <p className="text-muted-foreground text-[10px] tracking-wide uppercase">
                                depended by
                            </p>
                            <p className="text-sm font-semibold">
                                {nodeData.dependents}
                            </p>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </div>
    )
}

function EnvironmentGroupNode({ data }: NodeProps) {
    const nodeData = data as unknown as EnvironmentGroupNodeData
    const laneColor = getColorForEnvironment(nodeData.environment)

    return (
        <div className="border-border/60 pointer-events-none h-full w-full rounded-xl border bg-transparent p-3 shadow-sm">
            <div className="border-border/60 bg-card/75 flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 backdrop-blur-sm">
                <div className="flex items-center gap-2">
                    <span
                        className="inline-block h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: laneColor }}
                    />
                    <p className="text-xs font-semibold tracking-wide uppercase">
                        {nodeData.environment}
                    </p>
                </div>
                <div className="flex gap-1">
                    <Badge variant="outline" className="text-[10px]">
                        {nodeData.serviceCount} services
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                        {nodeData.linkCount} links
                    </Badge>
                </div>
            </div>
        </div>
    )
}

/**
 * Group node that wraps the sub-services of a parent service (react-flow
 * `parentId`-style group). Renders a header band with the parent identity
 * and a child-count badge; children are positioned inside it.
 */
function SubserviceGroupNode({ data }: NodeProps) {
    const nodeData = data as unknown as SubserviceGroupNodeData
    const status =
        nodeData.service.status ??
        (nodeData.service.isActive ? 'active' : 'inactive')
    const meta = statusMeta(status)

    return (
        <div className="border-border/60 bg-card/30 h-full w-full rounded-xl border p-2 shadow-sm">
            <div className="border-border/60 bg-card/75 mb-2 flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 backdrop-blur-sm">
                <div className="flex items-center gap-2">
                    <span
                        className={cn(
                            'inline-block size-2 rounded-full',
                            meta.dotClass
                        )}
                    />
                    <p className="truncate text-xs font-semibold">
                        {nodeData.service.name}
                    </p>
                    <Badge variant="outline" className="gap-1 text-[10px]">
                        <FolderTree aria-hidden className="size-4" />{' '}
                        {nodeData.childCount} sub
                    </Badge>
                </div>
                <span className="text-muted-foreground text-[10px] tracking-wide uppercase">
                    {nodeData.environment}
                </span>
            </div>
        </div>
    )
}

export function ServiceDependencyGraphPanel({
    services,
    dependencies: providedDependencies,
    dependencyRoutes = [],
    serviceEnvironments = {},
    environmentOrder = [],
    selectedEnvironment = 'all',
    onServiceClick,
    title = 'Service dependency graph',
    description = 'Dependency flow runs left-to-right (dependency → service). Required links are solid, optional links are dashed. Sub-services nest inside their parent.',
}: {
    services: ServiceGraphNode[]
    dependencies?: ServiceGraphDependency[]
    dependencyRoutes?: ServiceGraphDependencyRoute[]
    serviceEnvironments?: Record<string, string[]>
    environmentOrder?: string[]
    selectedEnvironment?: 'all' | string
    /** Called when a service node is clicked (drill-down). */
    onServiceClick?: (serviceId: string) => void
    title?: string
    description?: string
}) {
    const sortedServices = useMemo(() => {
        return [...services].sort((a, b) => a.name.localeCompare(b.name))
    }, [services])

    // When the parent already provides dependency data, skip our own queries
    const skipOwnQueries = providedDependencies !== undefined

    // Only fetch for real UUID service ids — never a `:id` template placeholder.
    const UUID_RE =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

    const dependencyQueries = useQueries({
        queries: skipOwnQueries
            ? []
            : sortedServices
                  .filter((service) => UUID_RE.test(service.id))
                  .map((service) =>
                      serviceEndpoints.dependencies.list.queryOptions({
                          input: {
                              params: { id: service.id },
                          },
                      })
                  ),
    })

    const loading = skipOwnQueries
        ? false
        : dependencyQueries.some((query) => query.isLoading)
    const hasDependencyError = skipOwnQueries
        ? false
        : dependencyQueries.some((query) => query.error)

    const dependencies: DependencyRecord[] = useMemo(() => {
        if (providedDependencies) {
            return providedDependencies.map((dependency) => ({
                id: dependency.id,
                serviceId: dependency.serviceId,
                dependsOnServiceId: dependency.dependsOnServiceId,
                isRequired: dependency.isRequired ?? true,
                enabledIn: dependency.enabledIn
                    ? [...dependency.enabledIn]
                    : undefined,
            }))
        }

        return dependencyQueries.flatMap((query) => {
            if (!query.data) return []
            return query.data.dependencies.map((dependency) => ({
                id: dependency.id,
                serviceId: dependency.serviceId,
                dependsOnServiceId: dependency.dependsOnServiceId,
                isRequired: dependency.isRequired,
            }))
        })
    }, [dependencyQueries, providedDependencies])

    // Stable navigation callback so node renders don't thrash.
    const navigate = useCallback(
        (serviceId: string) => {
            onServiceClick?.(serviceId)
        },
        [onServiceClick]
    )

    const graph = useMemo(
        () =>
            buildGraph({
                sortedServices,
                dependencies,
                dependencyRoutes,
                environmentOrder,
                selectedEnvironment,
                serviceEnvironments,
                navigate,
            }),
        [
            dependencies,
            dependencyRoutes,
            environmentOrder,
            selectedEnvironment,
            serviceEnvironments,
            sortedServices,
            navigate,
        ]
    )
    const hasServiceNodes = graph.nodes.some(
        (node) => node.type === 'serviceNode'
    )

    const handleNodeClick: NodeMouseHandler = useCallback(
        (_event, node) => {
            const data = node.data as unknown as ServiceNodeData | undefined
            if (data?.service?.id) {
                navigate(data.service.id)
            }
        },
        [navigate]
    )

    if (sortedServices.length === 0) {
        return (
            <section className="border-border/60 bg-card/40 rounded-2xl border p-6 backdrop-blur-xl">
                <h3 className="text-sm font-semibold">{title}</h3>
                <p className="text-muted-foreground mt-2 text-sm">
                    No services detected yet. Create services to visualize
                    dependency topology.
                </p>
            </section>
        )
    }

    return (
        <section className="border-border/60 bg-card/40 rounded-2xl border p-4 backdrop-blur-xl">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h3 className="text-sm font-semibold">{title}</h3>
                    <p className="text-muted-foreground text-xs">
                        {description}
                    </p>
                </div>

                <div className="flex flex-wrap gap-2">
                    <Badge variant="outline" className="gap-1">
                        <GitBranch aria-hidden className="size-4" />
                        {sortedServices.length} services
                    </Badge>
                    <Badge variant="outline" className="gap-1">
                        <Link2 aria-hidden className="size-4" />
                        {dependencies.length} links
                    </Badge>
                </div>
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="gap-1">
                    edge colors:
                </Badge>
                {graph.environments.map((environment) => (
                    <Badge
                        key={environment}
                        variant="outline"
                        className="gap-1 text-[10px]"
                    >
                        <span
                            className="inline-block h-2 w-2 rounded-full"
                            style={{
                                backgroundColor:
                                    getColorForEnvironment(environment),
                            }}
                        />
                        {environment}
                    </Badge>
                ))}
                <span className="bg-border mx-1 h-3 w-px" />
                <Badge variant="outline" className="gap-1 text-[10px]">
                    <span className="bg-foreground/70 inline-block h-0.5 w-4" />{' '}
                    required
                </Badge>
                <Badge variant="outline" className="gap-1 text-[10px]">
                    <span className="border-foreground/70 inline-block h-0.5 w-4 border-t border-dashed" />{' '}
                    optional
                </Badge>
                <Badge variant="outline" className="gap-1 text-[10px]">
                    <Layers aria-hidden className="size-4" /> dashed border = sub-service
                </Badge>
            </div>

            {!hasServiceNodes ? (
                <p
                    role="status"
                    className="text-muted-foreground mb-3 text-xs"
                >
                    No service is linked to an environment yet, so no service
                    node can be placed in a lane. Link services to environments
                    under the project’s environments settings.
                </p>
            ) : null}

            {hasDependencyError ? (
                <div className="border-destructive/30 bg-destructive/10 text-destructive mb-3 rounded-lg border px-3 py-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                        <AlertCircle aria-hidden className="size-4" />
                        Some dependency links could not be loaded.
                    </span>
                </div>
            ) : null}

            <div className="border-border/60 bg-background/70 h-150 w-full overflow-hidden rounded-xl border">
                <ReactFlow
                    nodes={graph.nodes}
                    edges={graph.edges}
                    nodeTypes={{
                        serviceNode: ServiceNode,
                        environmentGroup: EnvironmentGroupNode,
                        subserviceGroup: SubserviceGroupNode,
                    }}
                    fitView
                    fitViewOptions={{ padding: 0.2 }}
                    minZoom={0.3}
                    maxZoom={1.6}
                    /*
            Attribution left visible. `proOptions={{ hideAttribution: true }}`
            used to sit here, and React Flow permits that only under a React Flow
            Pro subscription — without one it breaches the licence, which is why
            the dev server warned on every render. Restore it only if this project
            actually holds that subscription.
          */
                    onNodeClick={handleNodeClick}
                >
                    <MiniMap pannable zoomable />
                    <Controls showInteractive={false} />
                    <Background
                        variant={BackgroundVariant.Dots}
                        gap={18}
                        size={1}
                    />
                </ReactFlow>
            </div>

            {loading ? (
                <p className="text-muted-foreground mt-3 text-xs">
                    Refreshing dependency topology…
                </p>
            ) : null}
        </section>
    )
}
