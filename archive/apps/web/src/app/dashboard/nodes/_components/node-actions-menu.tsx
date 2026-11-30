'use client'

import {
    ArrowDownToLine,
    ArrowUpFromLine,
    CirclePause,
    CirclePlay,
    MoreHorizontal,
    Trash2,
} from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'

import type {
    LifecycleNode,
    NodeLifecycleAction,
} from '../_utils/node-lifecycle-guard'

/**
 * Per-node Swarm lifecycle menu. Every item opens the shared confirmation, so a
 * role change or removal never writes on a single click. The API's quorum guard
 * remains the barrier; this only makes the consequence visible first.
 */
export function NodeActionsMenu({
    node,
    onAction,
    disabled,
}: {
    node: LifecycleNode
    onAction: (node: LifecycleNode, action: NodeLifecycleAction) => void
    disabled: boolean
}) {
    const isManager = node.swarmRole === 'manager'
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Node actions for ${node.hostname || node.nodeId}`}
                    title={
                        disabled
                            ? 'Requires platform administrator'
                            : 'Drain, pause, activate, promote, demote or delete this node'
                    }
                    disabled={disabled}
                >
                    <MoreHorizontal aria-hidden />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                {node.availability === 'active' ? (
                    <>
                        <DropdownMenuItem
                            onSelect={() => {
                                onAction(node, 'drain')
                            }}
                        >
                            <ArrowDownToLine aria-hidden className="size-4" /> Drain
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            onSelect={() => {
                                onAction(node, 'pause')
                            }}
                        >
                            <CirclePause aria-hidden className="size-4" /> Pause scheduling
                        </DropdownMenuItem>
                    </>
                ) : (
                    <DropdownMenuItem
                        onSelect={() => {
                            onAction(node, 'activate')
                        }}
                    >
                        <CirclePlay aria-hidden className="size-4" /> Activate
                    </DropdownMenuItem>
                )}
                {isManager ? (
                    <DropdownMenuItem
                        onSelect={() => {
                            onAction(node, 'demote')
                        }}
                    >
                        <ArrowDownToLine aria-hidden className="size-4" /> Demote to worker
                    </DropdownMenuItem>
                ) : (
                    <DropdownMenuItem
                        onSelect={() => {
                            onAction(node, 'promote')
                        }}
                    >
                        <ArrowUpFromLine aria-hidden className="size-4" /> Promote to
                        manager
                    </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onSelect={() => {
                        onAction(node, 'remove')
                    }}
                >
                    <Trash2 aria-hidden className="size-4" /> Delete from cluster
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
