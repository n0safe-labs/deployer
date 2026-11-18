'use client'

import { Network, Server } from 'lucide-react'

import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import { useFleetServers } from '@/domains/fleet/hooks'
import { useMeshLocalNode } from '@/domains/mesh/hooks'
import { useNodeScope } from '@/domains/node/node-context'

/**
 * NodeScopePicker — header control for switching between mesh-wide and per-node views.
 *
 * Renders a dropdown showing:
 * - "All Nodes (Mesh)" — global scope
 * - One entry per registered node — with "local" badge for this node
 *
 * When a node is selected, dashboard pages render node-scoped content.
 */
export function NodeScopePicker() {
    const { nodeId, setNodeId, localNodeId } = useNodeScope()
    const { data: serversData } = useFleetServers()
    const { data: localNode } = useMeshLocalNode()

    const servers = serversData?.items ?? []

    // Build the effective node list: include local node even if not in fleet yet
    const allNodes = (() => {
        const map = new Map<
            string,
            { nodeId: string; displayName?: string; status?: string }
        >()

        // Local node is always available
        if (localNode?.nodeId) {
            map.set(localNode.nodeId, {
                nodeId: localNode.nodeId,
                displayName: 'This node',
            })
        }

        for (const s of servers) {
            const id = (s as Record<string, unknown>).nodeId as
                string | undefined
            if (!id) continue
            map.set(id, {
                nodeId: id,
                displayName: (s as Record<string, unknown>).displayName as
                    string | undefined,
                status: (s as Record<string, unknown>).status as
                    string | undefined,
            })
        }

        return Array.from(map.values())
    })()

    if (allNodes.length <= 1) {
        // Single-node mesh — no picker needed, just show the mesh icon
        return (
            <div
                className="text-muted-foreground flex items-center gap-1.5 text-xs"
                title="Single-node mesh: pages show this node"
            >
                <Network className="size-4" aria-hidden />
                <span className="hidden sm:inline">Mesh</span>
            </div>
        )
    }

    return (
        <Select
            value={nodeId ?? '__mesh__'}
            onValueChange={(v) => {
                setNodeId(v === '__mesh__' ? null : v)
            }}
        >
            <SelectTrigger
                aria-label="Node scope: which node the pages show"
                title="Node scope: show the whole mesh or a single node"
                className="h-8 w-auto max-w-[11rem] min-w-9 gap-1.5 border-dashed text-xs sm:min-w-[140px]"
            >
                <Network className="size-4 shrink-0" aria-hidden />
                <span className="hidden min-w-0 truncate sm:block">
                    <SelectValue />
                </span>
            </SelectTrigger>
            <SelectContent>
                <SelectItem value="__mesh__">
                    <div className="flex items-center gap-1.5">
                        <Network aria-hidden className="size-4" />
                        <span>Whole mesh (all nodes)</span>
                    </div>
                </SelectItem>
                {allNodes.map((n) => (
                    <SelectItem key={n.nodeId} value={n.nodeId}>
                        <div className="flex items-center gap-1.5">
                            <Server aria-hidden className="size-4" />
                            <span>{n.displayName ?? n.nodeId.slice(0, 8)}</span>
                            {n.nodeId === localNodeId && (
                                <span className="bg-primary/10 text-primary rounded px-1 text-xs font-medium">
                                    local
                                </span>
                            )}
                        </div>
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}
