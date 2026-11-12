'use client'

import {
    Crown,
    Globe,
    HardDrive,
    Info,
    Network,
    Server,
    ShieldCheck,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import {
    PageHeader,
    PageLoadingState,
    PageErrorState,
    StatStrip,
    StatStripItem,
    StatusBadge,
} from '@/components/dashboard'
import { MeshPulse } from '@/components/dashboard/MeshPulse'
import {
    useClusterMaster,
    useClusterNodes,
    useClusterSnapshot,
    useUpdateClusterNode,
} from '@/domains/cluster/hooks'
import { AuthDashboardNodesNodeId } from '@/routes'

import { FleetWorkloadsPanel } from './_components/fleet-workloads-panel'
import { SwarmConfigPanel } from './_components/swarm-config-panel'
import { SwarmEventFeedPanel } from './_components/swarm-event-feed-panel'

interface ClusterNodeRow {
    nodeId: string
    hostname?: string
    swarmRole?: string
    platformRole?: string
    isMaster?: boolean
    isIngress?: boolean
    availability?: string
    state?: string
    labels?: Record<string, string>
}

function formatBytes(nano?: number | null, bytes?: number | null): string {
    // capacity is { nanoCpus, memoryBytes }
    if (bytes == null) return '—'
    const gib = bytes / 1024 ** 3
    if (gib >= 1) return `${gib.toFixed(1)} GiB`
    return `${(bytes / 1024 ** 2).toFixed(0)} MiB`
}

/**
 * Cluster — the Swarm cluster view.
 *
 * Shows the local cluster snapshot (node/manager counts, roles, ingress),
 * the elected controlling master, and the fleet node inventory with
 * role + ingress controls.
 */
export default function DashboardClusterPage() {
    const router = useRouter()
    const {
        data: snapshot,
        isLoading: snapshotLoading,
        error: snapshotError,
        refetch,
    } = useClusterSnapshot()
    const {
        data: nodesData,
        isLoading: nodesLoading,
        error: nodesError,
    } = useClusterNodes({ includeDown: true })
    const { data: master } = useClusterMaster()
    const updateNode = useUpdateClusterNode()
    const [includeDown] = useState(true)

    const nodes = useMemo<ClusterNodeRow[]>(
        () =>
            (nodesData ?? []).map((item) => ({
                nodeId: item.nodeId,
                hostname: item.hostname,
                swarmRole: item.swarmRole,
                platformRole: item.platformRole,
                isMaster: item.isMaster,
                isIngress: item.isIngress,
                availability: item.availability,
                state: item.state,
                labels: item.labels,
            })),
        [nodesData]
    )

    const isLoading = snapshotLoading || nodesLoading
    const error = snapshotError ?? nodesError

    const applyRole = (
        nodeId: string,
        platformRole: 'both' | 'control' | 'worker'
    ) => {
        updateNode.mutate({ params: { nodeId }, body: { platformRole } })
    }
    // `onCheckedChange` hands over the NEW value — send it as is.
    const setIngressNode = (nodeId: string, ingress: boolean) => {
        updateNode.mutate({ params: { nodeId }, body: { ingress } })
    }

    if (isLoading) return <PageLoadingState label="Loading cluster state…" />
    if (error) {
        return (
            <PageErrorState
                title="Unable to load cluster state"
                message={String(error)}
                onRetry={() => {
                    void refetch()
                }}
            />
        )
    }

    const localState = snapshot?.localNodeState ?? 'inactive'

    return (
        <div className="flex flex-col gap-6">
            <PageHeader
                title="Cluster"
                description="The Swarm command surface — live fleet spine, controlling master, and node inventory."
            />

            {/* Signature: the live mesh pulse */}
            <MeshPulse />

            {/* Overview strip */}
            <StatStrip>
                <StatStripItem
                    icon={Network}
                    label="Cluster state"
                    value={<StatusBadge status={localState} />}
                    hint={
                        snapshot?.clusterId
                            ? `${snapshot.clusterId.slice(0, 12)}…`
                            : undefined
                    }
                />
                <StatStripItem
                    icon={Server}
                    label="Nodes"
                    value={String(snapshot?.nodeCount ?? 0)}
                    hint={`${String(snapshot?.managerCount ?? 0)} managers`}
                />
                <StatStripItem
                    icon={Crown}
                    label="Controlling master"
                    value={
                        master?.nodeId ? (
                            <StatusBadge status={master.state} />
                        ) : (
                            '—'
                        )
                    }
                    hint={
                        master?.nodeId
                            ? `${master.nodeId.slice(0, 12)}… · term ${String(master.term)}`
                            : 'No master elected'
                    }
                />
                <StatStripItem
                    icon={ShieldCheck}
                    label="Control plane"
                    value={String(
                        nodes.filter((node) => node.swarmRole === 'manager')
                            .length
                    )}
                    hint="reachable managers"
                />
            </StatStrip>

            {/* Node inventory */}
            <Card>
                <CardHeader>
                    <CardTitle>Fleet nodes</CardTitle>
                    <CardDescription>
                        All nodes schedule user workloads (shared-node model) —
                        managers host control plane AND services.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Node</TableHead>
                                <TableHead>Role</TableHead>
                                <TableHead className="text-center">
                                    Master
                                </TableHead>
                                <TableHead
                                    className="text-center"
                                    title="Ingress nodes are kept free of workloads that ask to avoid them (placement `exclude-ingress`). Traefik itself runs on every node."
                                >
                                    Ingress node
                                </TableHead>
                                <TableHead>Availability</TableHead>
                                <TableHead>Platform role</TableHead>
                                <TableHead className="text-right">
                                    Capacity
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {nodes.length === 0 ? (
                                <TableRow>
                                    <TableCell
                                        colSpan={7}
                                        className="text-muted-foreground py-8 text-center text-sm"
                                    >
                                        No nodes discovered — is the engine in
                                        Swarm mode?
                                    </TableCell>
                                </TableRow>
                            ) : (
                                nodes.map((node) => {
                                    const rowData = (nodesData ?? []).find(
                                        (item) => item.nodeId === node.nodeId
                                    )
                                    const memBytes = rowData?.capacity
                                        ? rowData.capacity.memoryBytes
                                        : undefined
                                    return (
                                        <TableRow
                                            key={node.nodeId}
                                            className="focus-visible:ring-ring cursor-pointer focus-visible:ring-2 focus-visible:outline-none"
                                            role="link"
                                            tabIndex={0}
                                            aria-label={`Open node ${node.hostname ?? node.nodeId}`}
                                            onClick={() => {
                                                router.push(
                                                    AuthDashboardNodesNodeId({
                                                        nodeId: node.nodeId,
                                                    })
                                                )
                                            }}
                                            onKeyDown={(event) => {
                                                if (
                                                    event.key === 'Enter' ||
                                                    event.key === ' '
                                                ) {
                                                    event.preventDefault()
                                                    router.push(
                                                        AuthDashboardNodesNodeId(
                                                            {
                                                                nodeId: node.nodeId,
                                                            }
                                                        )
                                                    )
                                                }
                                            }}
                                        >
                                            <TableCell>
                                                <div className="flex items-center gap-2">
                                                    <Server className="text-muted-foreground size-4" />
                                                    <div>
                                                        <p className="font-mono text-sm">
                                                            {node.hostname ??
                                                                node.nodeId.slice(
                                                                    0,
                                                                    12
                                                                )}
                                                        </p>
                                                        <p className="text-muted-foreground font-mono text-xs">
                                                            {node.nodeId.slice(
                                                                0,
                                                                12
                                                            )}
                                                            …
                                                        </p>
                                                    </div>
                                                </div>
                                            </TableCell>
                                            <TableCell>
                                                <Badge
                                                    variant={
                                                        node.swarmRole ===
                                                        'manager'
                                                            ? 'default'
                                                            : 'secondary'
                                                    }
                                                >
                                                    {node.swarmRole ??
                                                        'unknown'}
                                                </Badge>
                                            </TableCell>
                                            <TableCell className="text-center">
                                                {node.isMaster ? (
                                                    <Crown
                                                        className="inline size-4 text-amber-500"
                                                        aria-label="master"
                                                    />
                                                ) : (
                                                    <span className="text-muted-foreground">
                                                        —
                                                    </span>
                                                )}
                                            </TableCell>
                                            <TableCell className="text-center">
                                                <Switch
                                                    checked={!!node.isIngress}
                                                    onCheckedChange={(
                                                        checked
                                                    ) => {
                                                        setIngressNode(
                                                            node.nodeId,
                                                            checked
                                                        )
                                                    }}
                                                    onClick={(e) => {
                                                        e.stopPropagation()
                                                    }}
                                                    aria-label={`Toggle ingress for ${node.hostname ?? node.nodeId}`}
                                                />
                                            </TableCell>
                                            <TableCell>
                                                <StatusBadge
                                                    status={
                                                        node.state ??
                                                        node.availability ??
                                                        'unknown'
                                                    }
                                                />
                                            </TableCell>
                                            <TableCell>
                                                <Select
                                                    value={
                                                        node.platformRole ??
                                                        'both'
                                                    }
                                                    onValueChange={(value) => {
                                                        applyRole(
                                                            node.nodeId,
                                                            value as
                                                                | 'both'
                                                                | 'control'
                                                                | 'worker'
                                                        )
                                                    }}
                                                >
                                                    <SelectTrigger
                                                        className="w-32"
                                                        aria-label="Platform role"
                                                    >
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="both">
                                                            both
                                                        </SelectItem>
                                                        <SelectItem value="control">
                                                            control
                                                        </SelectItem>
                                                        <SelectItem value="worker">
                                                            worker
                                                        </SelectItem>
                                                    </SelectContent>
                                                </Select>
                                            </TableCell>
                                            <TableCell className="text-right">
                                                <span className="text-muted-foreground inline-flex items-center gap-1 text-sm">
                                                    <HardDrive className="size-3.5" />{' '}
                                                    {formatBytes(
                                                        undefined,
                                                        memBytes
                                                    )}
                                                </span>
                                            </TableCell>
                                        </TableRow>
                                    )
                                })
                            )}
                        </TableBody>
                    </Table>
                    {!includeDown && (
                        <p className="text-muted-foreground mt-2 flex items-center gap-1 text-xs">
                            <Info className="size-3" /> Down nodes are hidden —
                            enable “include down” to show them.
                        </p>
                    )}
                </CardContent>
            </Card>

            {/* Live fleet workloads — swarm services + tasks */}
            <FleetWorkloadsPanel />

            {/* Live orchestrator events — the SEQUENCE, which the state tables above
          cannot show, with task failure reasons attached server-side. */}
            <SwarmEventFeedPanel />

            {/* Swarm participation — how this node joins / its master policy */}
            <SwarmConfigPanel />

            <p className="text-muted-foreground flex items-center gap-1 text-xs">
                <Globe className="size-3" /> Ingress-tagged nodes receive public
                traffic via the Traefik swarm provider.
            </p>
        </div>
    )
}
