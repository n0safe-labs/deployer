'use client'

import { ArrowLeft } from 'lucide-react'
import { useMemo } from 'react'

import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'
import {
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger,
} from '@n0safe-labs/ui/components/shadcn/tabs'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import {
    Freshness,
    PageHeader,
    PageErrorState,
    ScopeLabel,
    StreamReconnectBanner,
} from '@/components/dashboard'
import { useNow } from '@/components/dashboard/use-now'
import { useClusterNodes } from '@/domains/cluster/hooks'
import { useDeploymentList } from '@/domains/deployment/hooks'
import { useFleetServers, useFleetAllocations } from '@/domains/fleet/hooks'
import {
    useMeshLocalNode,
    useMeshNodeConfig,
    useMeshSseState,
} from '@/domains/mesh/hooks'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'
import { AuthDashboardNodes, AuthDashboardNodesNodeId } from '@/routes'
import { useParams } from '@/routes/hooks'

import { CopyableMono } from '../../network/_components/copy-button'
import { PresenceBadge } from '../_components/presence-badge'
import { nodeEngineState } from '../_utils/node-engine-state'
import { liveNodeIds, nodePresence } from '../_utils/node-presence'

import { NodeConfigTab } from './_components/node-config-tab'
import { NodeCapacityTab } from './_components/node-capacity-tab'
import {
    NodeDeploymentsTab,
    type DeploymentRow,
} from './_components/node-deployments-tab'
import { NodeFleetTab } from './_components/node-fleet-tab'
import {
    NodeOverviewTab,
    type NodeDetail,
} from './_components/node-overview-tab'
import { isNodeTab, nodeTabSchema, type NodeTab } from './_models/node-tab'

/**
 * Node workspace — everything scoped to a single node. Presence comes from
 * `nodePresence` (live mesh + last seen), not from the registry's status.
 *
 * The active tab is `?tab=` (see `./_models/node-tab.ts`) so the view is
 * linkable and back/forward move between tabs.
 */
export function NodeDetailView() {
    const params = useParams(AuthDashboardNodesNodeId)
    const nodeId = params.nodeId
    const [query, setQuery] = useSafeQueryParamStatesFromZod(nodeTabSchema, {
        history: 'push',
    })
    const tab: NodeTab = query.tab
    const now = useNow()

    const {
        data: serversData,
        isLoading,
        error,
        dataUpdatedAt,
        refetch,
    } = useFleetServers()
    const { data: allocationsData, refetch: refetchAllocations } =
        useFleetAllocations({
            serverNodeId: nodeId,
        })
    const { data: clusterNodes } = useClusterNodes({ includeDown: true })
    const { data: localNode } = useMeshLocalNode()
    const isLocal = localNode?.nodeId === nodeId
    const { data: localNodeConfig } = useMeshNodeConfig({ enabled: isLocal })
    const { state: meshEvent, status: streamStatus } = useMeshSseState()
    const canManage = useIsPlatformAdmin()

    const node = useMemo<NodeDetail | null>(() => {
        // Match by nodeId (UUID) or swarmNodeId (Docker Swarm short id).
        const item = (serversData?.items ?? []).find(
            (i) => i.nodeId === nodeId || i.swarmNodeId === nodeId
        )
        if (!item) return null
        const engineNode = item.swarmNodeId
            ? (clusterNodes ?? []).find((n) => n.nodeId === item.swarmNodeId)
            : undefined
        return {
            nodeId: item.nodeId,
            swarmNodeId: item.swarmNodeId ?? null,
            serverUrl: item.serverUrl,
            displayName: item.displayName,
            status: item.status,
            lastSeenAt: item.lastSeenAt,
            // Null (not "unknown") when the Swarm inventory read failed.
            engineState:
                clusterNodes === undefined ? null : nodeEngineState(engineNode),
            labels: engineNode?.labels ?? {},
            maxCpuMillicores: item.maxCpuMillicores,
            maxMemoryMb: item.maxMemoryMb,
            allocationSummary: item.allocationSummary,
        }
    }, [serversData, clusterNodes, nodeId])

    const deploymentQuery = useMemo(
        () => ({
            query: {
                filter: { nodeId: { operator: 'eq' as const, value: nodeId } },
                limit: 10,
                offset: 0,
            },
        }),
        [nodeId]
    )
    const { data: deploymentsData } = useDeploymentList(deploymentQuery)
    const deployments = useMemo<DeploymentRow[]>(() => {
        const raw = deploymentsData as { data?: DeploymentRow[] } | undefined
        return raw?.data ?? []
    }, [deploymentsData])

    const liveMember =
        (meshEvent?.nodes ?? []).find((n) => n.nodeId === nodeId) ?? null

    if (isLoading) {
        return (
            <div
                className="space-y-5"
                aria-busy="true"
                aria-label="Loading node"
            >
                <div className="space-y-2">
                    <Skeleton className="h-3 w-12" />
                    <Skeleton className="h-8 w-64" />
                    <Skeleton className="h-4 w-96 max-w-full" />
                </div>
                <Skeleton className="h-9 w-80 max-w-full" />
                <Skeleton className="h-64 w-full rounded-xl" />
            </div>
        )
    }
    if (error && !node) {
        return (
            <PageErrorState
                title="Failed to load node"
                message="The node registry could not be fetched. Check that the API is reachable, then retry."
                onRetry={() => void refetch()}
            />
        )
    }
    if (!node) {
        return (
            <PageErrorState
                title="Node not found"
                message={`No node with id ${nodeId} is registered in this mesh. It may have been revoked, or the link is stale.`}
                secondaryAction={
                    <AuthDashboardNodes.Link className="hover:bg-accent inline-flex h-8 items-center gap-1 rounded-md border px-3 text-sm">
                        <ArrowLeft className="size-3.5" /> All nodes
                    </AuthDashboardNodes.Link>
                }
            />
        )
    }

    const nodeName = node.displayName ?? node.nodeId.slice(0, 8)
    const presence = nodePresence(
        node,
        now,
        liveNodeIds(meshEvent?.nodes ?? []),
        localNode?.nodeId
    )

    return (
        <div className="space-y-5">
            <AuthDashboardNodes.Link className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm">
                <ArrowLeft className="size-3.5" /> All nodes
            </AuthDashboardNodes.Link>
            <PageHeader
                eyebrow="Node"
                title={nodeName}
                description={
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>
                            {isLocal
                                ? 'The node you are connected to.'
                                : 'A remote node in the mesh. Docker operations always target the node you are connected to.'}
                        </span>
                        <CopyableMono
                            value={node.nodeId}
                            label="Copy node id"
                        />
                    </span>
                }
                badge={
                    <>
                        <ScopeLabel scope="node" nodeName={nodeName} />
                        <PresenceBadge presence={presence} />
                    </>
                }
                actions={<Freshness dataUpdatedAt={dataUpdatedAt} />}
            />

            <StreamReconnectBanner status={streamStatus} />

            <Tabs
                value={tab}
                onValueChange={(value) => {
                    if (isNodeTab(value)) setQuery({ tab: value })
                }}
            >
                <div className="overflow-x-auto">
                    <TabsList variant="line" aria-label="Node sections">
                        <TabsTrigger value="overview">Overview</TabsTrigger>
                        <TabsTrigger value="capacity">Capacity</TabsTrigger>
                        <TabsTrigger value="deployments">
                            Deployments
                        </TabsTrigger>
                        <TabsTrigger value="fleet">Swarm resources</TabsTrigger>
                        <TabsTrigger value="configuration">
                            Configuration
                        </TabsTrigger>
                    </TabsList>
                </div>
                <TabsContent value="overview">
                    <NodeOverviewTab
                        node={node}
                        replicaCount={
                            liveMember
                                ? (meshEvent?.replicas ?? []).filter(
                                      (replica) => replica.nodeId === nodeId
                                  ).length
                                : null
                        }
                        // `undefined` = the read has not produced data (pending
                        // or failed): never paint that as "no allocation".
                        allocations={allocationsData?.items}
                        onRetryAllocations={() => void refetchAllocations()}
                    />
                </TabsContent>
                <TabsContent value="capacity">
                    <NodeCapacityTab
                        node={node}
                        allocations={allocationsData?.items}
                        onRetryAllocations={() => void refetchAllocations()}
                    />
                </TabsContent>
                <TabsContent value="deployments">
                    <NodeDeploymentsTab deployments={deployments} />
                </TabsContent>
                <TabsContent value="fleet">
                    <NodeFleetTab
                        swarmNodeId={node.swarmNodeId}
                        isLocal={isLocal}
                    />
                </TabsContent>
                <TabsContent value="configuration">
                    <NodeConfigTab
                        isLocal={isLocal}
                        config={localNodeConfig}
                        swarmNodeId={node.swarmNodeId}
                        labels={node.labels}
                        canManage={canManage}
                    />
                </TabsContent>
            </Tabs>
        </div>
    )
}

