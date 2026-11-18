'use client'

import {
    ChevronDown,
    ChevronUp,
    Crown,
    Download,
    MoreHorizontal,
    Pause,
    Play,
    Server,
    Trash2,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'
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

import type { ClusterNodeInventoryRow } from '@deployer/fleet-contracts'

import { EmptyState, PageErrorState, StatusBadge } from '@/components/dashboard'
import {
    useRemoveClusterNode,
    useUpdateClusterNode,
    useUpdateClusterNodeLifecycle,
} from '@/domains/cluster/hooks'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'
import { AuthDashboardNodesNodeId } from '@/routes'

import { CopyId } from '../../_components/copy-id-button'
import { Hint } from '../../_components/hint'
import { RelativeTime } from '../../_components/relative-time'
import {
    confirmationFor,
    lifecycleConfirmationFor,
    type Confirmation,
    type GuardNode,
    type GuardTask,
    type NodeChange,
    type NodeLifecycleAction,
} from '../_utils/node-change-guard'

import { ConfirmNodeChangeDialog } from './confirm-node-change-dialog'

const ROLE_HELP = {
    both: 'both — control plane and user workloads',
    control: 'control — control plane only, no user workloads',
    worker: 'worker — user workloads only, no control plane',
} as const

function formatMemory(bytes: number | null): string {
    if (bytes === null || bytes <= 0) return '—'
    const gib = bytes / 1024 ** 3
    return gib >= 1
        ? `${gib.toFixed(1)} GiB`
        : `${(bytes / 1024 ** 2).toFixed(0)} MiB`
}

function HeadWithHint({
    children,
    hint,
    className,
}: {
    children: string
    hint: string
    className?: string
}) {
    return (
        <TableHead className={className}>
            <Hint content={hint}>
                <span className="underline decoration-dotted underline-offset-4">
                    {children}
                </span>
            </Hint>
        </TableHead>
    )
}

type PendingAction =
    | {
          kind: 'change'
          node: GuardNode
          change: NodeChange
          confirmation: Confirmation
      }
    | {
          kind: 'lifecycle'
          node: GuardNode
          action: NodeLifecycleAction
          confirmation: Confirmation
      }

const LIFECYCLE_DONE: Record<NodeLifecycleAction, string> = {
    drain: 'Node drained — its tasks are being rescheduled',
    activate: 'Node activated',
    pause: 'Node paused — no new tasks will be scheduled there',
    promote: 'Node promoted to manager',
    demote: 'Node demoted to worker',
    remove: 'Node removed from the cluster',
}

/** The fleet inventory with lifecycle, role and ingress controls; risky edits go through a confirmation that states the consequence. */
export function ClusterNodesTable({
    nodes,
    tasks = [],
    unavailable = false,
    onRetryNodes,
}: {
    nodes: ClusterNodeInventoryRow[]
    tasks?: readonly GuardTask[]
    /** The inventory read failed: the row set is unknown, not empty. */
    unavailable?: boolean
    onRetryNodes?: () => void
}) {
    const router = useRouter()
    const update = useUpdateClusterNode()
    const lifecycle = useUpdateClusterNodeLifecycle()
    const remove = useRemoveClusterNode()
    const canManage = useIsPlatformAdmin()
    const [pending, setPending] = useState<PendingAction | null>(null)

    const guardNodes: GuardNode[] = nodes.map((n) => ({
        nodeId: n.nodeId,
        hostname: n.hostname,
        swarmRole: n.swarmRole,
        platformRole: n.platformRole,
        isMaster: n.isMaster,
        isIngress: n.isIngress,
    }))

    const apply = (nodeId: string, change: NodeChange) => {
        const body =
            change.kind === 'platformRole'
                ? { platformRole: change.role }
                : { ingress: change.ingress }
        update.mutate(
            { params: { nodeId }, body },
            {
                onSuccess: () => {
                    toast.success('Node updated')
                    setPending(null)
                },
                onError: (err) => {
                    toast.error(
                        err instanceof Error
                            ? err.message
                            : 'Could not update the node'
                    )
                },
            }
        )
    }

    const applyLifecycle = (
        nodeId: string,
        action: NodeLifecycleAction
    ) => {
        if (action === 'remove') {
            remove.mutate(
                { params: { nodeId }, body: {} },
                {
                    onSuccess: (result) => {
                        const failed = result.stages.filter(
                            (stage) => stage.status === 'failed'
                        )
                        if (failed.length > 0) {
                            toast.warning(
                                'Node removed, with cleanup failures',
                                {
                                    description: failed
                                        .map(
                                            (stage) =>
                                                `${stage.step}: ${stage.detail ?? 'failed'}`
                                        )
                                        .join(' · '),
                                }
                            )
                        } else {
                            toast.success(LIFECYCLE_DONE.remove)
                        }
                        setPending(null)
                    },
                    onError: (err) => {
                        toast.error(
                            err instanceof Error
                                ? err.message
                                : 'Could not remove the node'
                        )
                    },
                }
            )
            return
        }
        lifecycle.mutate(
            { nodeId, action },
            {
                onSuccess: () => {
                    toast.success(LIFECYCLE_DONE[action])
                    setPending(null)
                },
                onError: (err) => {
                    toast.error(
                        err instanceof Error
                            ? err.message
                            : 'Could not change the node'
                    )
                },
            }
        )
    }

    const request = (node: GuardNode, change: NodeChange) => {
        const confirmation = confirmationFor(node, change, guardNodes)
        if (confirmation === null) apply(node.nodeId, change)
        else setPending({ kind: 'change', node, change, confirmation })
    }

    const requestLifecycle = (
        node: GuardNode,
        action: NodeLifecycleAction
    ) => {
        setPending({
            kind: 'lifecycle',
            node,
            action,
            confirmation: lifecycleConfirmationFor(
                node,
                action,
                tasks,
                guardNodes
            ),
        })
    }

    const busy = update.isPending || lifecycle.isPending || remove.isPending

    return (
        <Card>
            <CardHeader>
                <CardTitle>Nodes</CardTitle>
                <CardDescription>
                    Every node runs user workloads (shared-node model); managers
                    also hold the cluster state. Changes to roles that could
                    lose the majority of managers ask for confirmation first.
                </CardDescription>
            </CardHeader>
            <CardContent>
                {canManage ? null : (
                    <p className="text-muted-foreground mb-3 text-xs">
                        Read-only: changing a node&apos;s lifecycle, ingress
                        flag or platform role is a platform-administrator
                        action.
                    </p>
                )}
                {unavailable ? (
                    <PageErrorState
                        title="Swarm inventory unavailable"
                        message="The node list could not be read, so the fleet is unknown — not empty. Check that the API is reachable, then retry."
                        onRetry={onRetryNodes}
                    />
                ) : nodes.length === 0 ? (
                    <EmptyState
                        compact
                        icon={Server}
                        title="No nodes in the Swarm inventory"
                        description="Nodes appear here once they join the Swarm. If this stays empty, the Docker engine on this machine may not be in Swarm mode — see Swarm participation below."
                    />
                ) : (
                    <Table stickyHeader>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Node</TableHead>
                                <HeadWithHint hint="Swarm role. Managers keep the cluster state and need a majority (quorum) to stay writable; workers only run tasks.">
                                    Swarm role
                                </HeadWithHint>
                                <HeadWithHint
                                    className="text-center"
                                    hint="The manager currently coordinating the platform (elected among managers)."
                                >
                                    Master
                                </HeadWithHint>
                                <HeadWithHint
                                    className="text-center"
                                    hint="Labels the node as ingress. Workloads with the placement rule exclude-ingress are kept off it. Traefik itself runs on every node."
                                >
                                    Ingress node
                                </HeadWithHint>
                                <HeadWithHint hint="Whether the node is up. Last seen is the latest heartbeat the platform received from it.">
                                    Status
                                </HeadWithHint>
                                <HeadWithHint hint="What the platform lets this node do: both, control only, or worker only.">
                                    Platform role
                                </HeadWithHint>
                                <TableHead className="text-right">
                                    Memory
                                </TableHead>
                                <TableHead className="text-right">
                                    Actions
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {nodes.map((node, index) => {
                                const guard = guardNodes[index]
                                if (guard === undefined) return null
                                const label =
                                    node.hostname || node.nodeId.slice(0, 12)
                                return (
                                    <TableRow
                                        key={node.nodeId}
                                        className="hover:bg-accent/30"
                                    >
                                        <TableCell>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    router.push(
                                                        AuthDashboardNodesNodeId(
                                                            {
                                                                nodeId: node.nodeId,
                                                            }
                                                        )
                                                    )
                                                }}
                                                className="focus-visible:outline-ring block rounded text-left font-mono text-sm font-medium hover:underline focus-visible:outline-2"
                                                aria-label={`Open node ${label}`}
                                            >
                                                {label}
                                            </button>
                                            <CopyId
                                                value={node.nodeId}
                                                label="node id"
                                            />
                                        </TableCell>
                                        <TableCell>
                                            <Badge
                                                variant={
                                                    node.swarmRole === 'manager'
                                                        ? 'default'
                                                        : 'secondary'
                                                }
                                            >
                                                {node.swarmRole}
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="text-center">
                                            {node.isMaster ? (
                                                <span className="inline-flex items-center gap-1 text-xs">
                                                    <Crown
                                                        className="text-leader size-4"
                                                        aria-hidden
                                                    />
                                                    Master
                                                </span>
                                            ) : (
                                                <span className="text-muted-foreground">
                                                    —
                                                </span>
                                            )}
                                        </TableCell>
                                        <TableCell className="text-center">
                                            <Switch
                                                checked={node.isIngress}
                                                disabled={busy || !canManage}
                                                onCheckedChange={(checked) => {
                                                    request(guard, {
                                                        kind: 'ingress',
                                                        ingress: checked,
                                                    })
                                                }}
                                                aria-label={`Ingress node: ${label}`}
                                            />
                                        </TableCell>
                                        <TableCell>
                                            <div className="flex flex-col items-start gap-0.5">
                                                <StatusBadge
                                                    status={node.state}
                                                />
                                                <span className="text-muted-foreground text-xs">
                                                    seen{' '}
                                                    <RelativeTime
                                                        value={
                                                            node.lastSeenAt ??
                                                            node.lastHeartbeatAt
                                                        }
                                                        fallback="never"
                                                    />
                                                </span>
                                                {node.availability !==
                                                'active' ? (
                                                    <span className="text-muted-foreground text-xs">
                                                        availability:{' '}
                                                        {node.availability}
                                                    </span>
                                                ) : null}
                                            </div>
                                        </TableCell>
                                        <TableCell>
                                            <Select
                                                value={node.platformRole}
                                                disabled={busy || !canManage}
                                                onValueChange={(value) => {
                                                    request(guard, {
                                                        kind: 'platformRole',
                                                        role: value as
                                                            | 'both'
                                                            | 'control'
                                                            | 'worker',
                                                    })
                                                }}
                                            >
                                                <SelectTrigger
                                                    className="w-32"
                                                    aria-label={`Platform role: ${label}`}
                                                >
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {(
                                                        Object.keys(
                                                            ROLE_HELP
                                                        ) as (keyof typeof ROLE_HELP)[]
                                                    ).map((role) => (
                                                        <SelectItem
                                                            key={role}
                                                            value={role}
                                                        >
                                                            {ROLE_HELP[role]}
                                                        </SelectItem>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                        </TableCell>
                                        <TableCell className="text-muted-foreground text-right tabular-nums">
                                            {formatMemory(
                                                node.capacity.memoryBytes
                                            )}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <DropdownMenu>
                                                <DropdownMenuTrigger asChild>
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="icon-sm"
                                                        aria-label={`Lifecycle actions for ${label}`}
                                                        disabled={
                                                            busy || !canManage
                                                        }
                                                    >
                                                        <MoreHorizontal />
                                                    </Button>
                                                </DropdownMenuTrigger>
                                                <DropdownMenuContent align="end">
                                                    <DropdownMenuItem
                                                        disabled={
                                                            node.availability ===
                                                            'drain'
                                                        }
                                                        onSelect={() => {
                                                            requestLifecycle(
                                                                guard,
                                                                'drain'
                                                            )
                                                        }}
                                                    >
                                                        <Download /> Drain…
                                                    </DropdownMenuItem>
                                                    <DropdownMenuItem
                                                        disabled={
                                                            node.availability ===
                                                            'active'
                                                        }
                                                        onSelect={() => {
                                                            requestLifecycle(
                                                                guard,
                                                                'activate'
                                                            )
                                                        }}
                                                    >
                                                        <Play /> Activate…
                                                    </DropdownMenuItem>
                                                    <DropdownMenuItem
                                                        disabled={
                                                            node.availability ===
                                                            'pause'
                                                        }
                                                        onSelect={() => {
                                                            requestLifecycle(
                                                                guard,
                                                                'pause'
                                                            )
                                                        }}
                                                    >
                                                        <Pause /> Pause…
                                                    </DropdownMenuItem>
                                                    <DropdownMenuSeparator />
                                                    <DropdownMenuItem
                                                        disabled={
                                                            node.swarmRole !==
                                                            'worker'
                                                        }
                                                        onSelect={() => {
                                                            requestLifecycle(
                                                                guard,
                                                                'promote'
                                                            )
                                                        }}
                                                    >
                                                        <ChevronUp /> Promote to
                                                        manager…
                                                    </DropdownMenuItem>
                                                    <DropdownMenuItem
                                                        disabled={
                                                            node.swarmRole !==
                                                            'manager'
                                                        }
                                                        onSelect={() => {
                                                            requestLifecycle(
                                                                guard,
                                                                'demote'
                                                            )
                                                        }}
                                                    >
                                                        <ChevronDown /> Demote to
                                                        worker…
                                                    </DropdownMenuItem>
                                                    <DropdownMenuSeparator />
                                                    <DropdownMenuItem
                                                        className="text-destructive focus:text-destructive"
                                                        disabled={
                                                            !canManage || busy
                                                        }
                                                        onSelect={() => {
                                                            requestLifecycle(
                                                                guard,
                                                                'remove'
                                                            )
                                                        }}
                                                    >
                                                        <Trash2 /> Remove from
                                                        cluster…
                                                    </DropdownMenuItem>
                                                </DropdownMenuContent>
                                            </DropdownMenu>
                                        </TableCell>
                                    </TableRow>
                                )
                            })}
                        </TableBody>
                    </Table>
                )}
                <ConfirmNodeChangeDialog
                    confirmation={pending?.confirmation ?? null}
                    pending={busy}
                    onCancel={() => {
                        setPending(null)
                    }}
                    onConfirm={() => {
                        if (!pending) return
                        if (pending.kind === 'change')
                            apply(pending.node.nodeId, pending.change)
                        else
                            applyLifecycle(
                                pending.node.nodeId,
                                pending.action
                            )
                    }}
                />
            </CardContent>
        </Card>
    )
}
