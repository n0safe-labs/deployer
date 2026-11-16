'use client'

import { useSuspenseQuery } from '@tanstack/react-query'
import { Cpu, Globe, Info, Network, Server, WifiOff } from 'lucide-react'
import { useMemo, useState } from 'react'


import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import {
    Freshness,
    PageHeader,
    ScopeLabel,
    StatStrip,
    StatStripItem,
    StreamReconnectBanner,
} from '@/components/dashboard'
import { useNow } from '@/components/dashboard/use-now'
import { useClusterNodes } from '@/domains/cluster/hooks'
import { useFleetAllocations, useFleetServersSuspense } from '@/domains/fleet/hooks'
import { useMeshLocalNode, useMeshSseState } from '@/domains/mesh/hooks'
import { AuthDashboardNodesNodeId } from '@/routes'
import { usePush } from '@/routes/hooks'

import { FleetTopologyPanel } from './_components/fleet-topology-panel'
import { NodesTable, type NodeRow } from './_components/nodes-table'
import { nodeEngineState } from './_utils/node-engine-state'
import {
    comparePresence,
    isPresent,
    liveNodeIds,
    nodePresence,
} from './_utils/node-presence'

type PresenceFilter = 'all' | 'online' | 'offline'

const FILTERS: readonly { id: PresenceFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'online', label: 'Online' },
    { id: 'offline', label: 'Offline' },
]

export function NodesSkeleton() {
    return (
        <div className="space-y-5" aria-busy="true" aria-label="Loading nodes">
            <div className="space-y-2">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-8 w-56" />
                <Skeleton className="h-4 w-96 max-w-full" />
            </div>
            <Skeleton className="h-12 w-full rounded-xl" />
            <Skeleton className="h-96 w-full rounded-xl" />
        </div>
    )
}

/**
 * Nodes — the fleet view of the mesh.
 *
 * Presence (online / stale / offline) is derived from live mesh membership and
 * `lastSeenAt` by `nodePresence`, never from the registry's `status`/`healthy`,
 * which only describe the registry row and stay "active" for dead nodes. Engine
 * state comes from the Swarm inventory (`nodeEngineState`), so a stopped node
 * reads Down instead of "registered".
 */
export function NodesView() {
    const pushNode = usePush(AuthDashboardNodesNodeId)
    // ── THE ONE READ THIS PAGE CANNOT PAINT WITHOUT ────────────────────────
    // `useSuspenseQuery` awaits the promise the server streamed for the same
    // cache entry, so the shell above renders immediately and this component
    // suspends until the registry arrives — without a second request.
    const { data: serversData, dataUpdatedAt } = useFleetServersSuspense()
    const { data: allocationsData } = useFleetAllocations()
    const { data: clusterNodes } = useClusterNodes({ includeDown: true })
    const { data: localNode } = useMeshLocalNode()
    const { state: meshEvent, status: streamStatus } = useMeshSseState()
    const now = useNow()
    const [filter, setFilter] = useState<PresenceFilter>('all')

    const rows = useMemo<NodeRow[]>(() => {
        const live = liveNodeIds(meshEvent?.nodes ?? [])
        const localId =
            localNode?.nodeId ??
            meshEvent?.nodes.find((n) => n.local)?.nodeId ??
            null
        const engineBySwarmId = new Map(
            (clusterNodes ?? []).map((node) => [node.nodeId, node])
        )
        return serversData.items
            .map((item) => ({
                node: item,
                presence: nodePresence(item, now, live, localId),
            }))
            .sort(comparePresence)
            .map(({ node, presence }) => ({
                nodeId: node.nodeId,
                displayName: node.displayName,
                status: node.status,
                lastSeenAt: node.lastSeenAt,
                presence,
                engineState: nodeEngineState(
                    node.swarmNodeId
                        ? engineBySwarmId.get(node.swarmNodeId)
                        : null
                ),
            }))
    }, [serversData, clusterNodes, meshEvent, localNode, now])

    // No loading/error branch here: the suspense boundary owns the fallback, and a
    // rejected read throws to the page's error boundary instead of rendering a
    // second, competing verdict.

    const onlineCount = rows.filter((r) => isPresent(r.presence)).length
    const offlineCount = rows.length - onlineCount
    const visible = rows.filter((r) =>
        filter === 'all'
            ? true
            : filter === 'online'
              ? isPresent(r.presence)
              : !isPresent(r.presence)
    )
    const allocationCount = allocationsData?.items.length ?? 0

    return (
        <div className="space-y-5">
            <PageHeader
                eyebrow="Nodes"
                title="Node fleet"
                description="Every node registered in the mesh and whether it is actually connected right now. Open a node to see its deployments, network identity and configuration."
                badge={<ScopeLabel scope="mesh" />}
                actions={<Freshness dataUpdatedAt={dataUpdatedAt} />}
            />

            <StreamReconnectBanner status={streamStatus} />

            <StatStrip>
                <StatStripItem
                    icon={Server}
                    label="Registered"
                    value={rows.length}
                />
                <StatStripItem
                    icon={Network}
                    label="Online"
                    value={
                        <>
                            {onlineCount}
                            <span className="text-muted-foreground font-normal">
                                {' '}
                                / {rows.length}
                            </span>
                        </>
                    }
                    tone={
                        rows.length > 0 && onlineCount === 0
                            ? 'danger'
                            : onlineCount < rows.length
                              ? 'pending'
                              : 'live'
                    }
                    hint={
                        streamStatus === 'connected'
                            ? 'live mesh stream'
                            : `mesh stream ${streamStatus}`
                    }
                />
                <StatStripItem
                    icon={WifiOff}
                    label="Offline"
                    value={offlineCount}
                />
                <StatStripItem
                    icon={Cpu}
                    label="Allocations"
                    value={allocationCount}
                />
            </StatStrip>

            {offlineCount > 0 ? (
                <div
                    role="note"
                    className="border-border/60 bg-muted/30 flex items-start gap-2 rounded-lg border px-4 py-3 text-sm"
                >
                    <Info className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                    <p className="text-muted-foreground">
                        <span className="text-foreground font-medium">
                            {offlineCount} offline{' '}
                            {offlineCount === 1 ? 'node' : 'nodes'} in the
                            registry.
                        </span>{' '}
                        They are not connected and have not reported for over 24
                        hours (or were revoked). The registry keeps every node
                        that ever joined, so they stay listed until removed —
                        they are dimmed below and take no part in scheduling.
                        Removing them needs an API that does not exist yet.
                    </p>
                </div>
            ) : null}

            <Card>
                <CardHeader>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1.5">
                            <CardTitle>Registered nodes</CardTitle>
                            <CardDescription>
                                Online first. Presence is live mesh evidence,
                                Engine is the Docker engine’s own state, and
                                “Registry” is the node’s record — it stays
                                “registered” for a dead node.
                            </CardDescription>
                        </div>
                        <div
                            role="group"
                            aria-label="Filter nodes by presence"
                            className="flex gap-1"
                        >
                            {FILTERS.map((f) => (
                                <Button
                                    key={f.id}
                                    type="button"
                                    size="sm"
                                    variant={
                                        filter === f.id ? 'secondary' : 'ghost'
                                    }
                                    aria-pressed={filter === f.id}
                                    onClick={() => {
                                        setFilter(f.id)
                                    }}
                                >
                                    {f.label}
                                    <Badge
                                        variant="outline"
                                        className="ml-1.5 px-1.5 font-normal tabular-nums"
                                    >
                                        {f.id === 'all'
                                            ? rows.length
                                            : f.id === 'online'
                                              ? onlineCount
                                              : offlineCount}
                                    </Badge>
                                </Button>
                            ))}
                        </div>
                    </div>
                </CardHeader>
                <CardContent>
                    <NodesTable
                        rows={visible}
                        totalCount={rows.length}
                        onClearFilter={() => {
                            setFilter('all')
                        }}
                    />
                </CardContent>
            </Card>

            <section className="space-y-3">
                <h2 className="text-muted-foreground flex items-center gap-2 text-sm font-semibold tracking-[0.16em] uppercase">
                    <Globe className="size-4" /> Live topology
                </h2>
                <FleetTopologyPanel
                    onNodeOpen={(nodeId) => {
                        pushNode({ nodeId })
                    }}
                />
            </section>
        </div>
    )
}

