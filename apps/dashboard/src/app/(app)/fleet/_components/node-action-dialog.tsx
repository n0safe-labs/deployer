'use client'

import type { FleetNode, FleetNodeAction } from '@deployer/bff-contracts'
import { ConfirmDialog } from '@deployer/ui/dashboard'

import { useChangeNode } from '@/domains/fleet/hooks'
import {
    NODE_ACTION_COPY,
    nodeActionConsequence,
} from '@/domains/fleet/models/labels'

import { NodeLifecycleDialog } from './node-lifecycle-dialog'

/**
 * One confirmation for the six node lifecycle actions. Mounted only while an action is pending
 * (and keyed by it), so its mutation carries that action's own verb into the toast.
 *
 * Drain, pause and activate are preview-first (D01): they open the lifecycle
 * dialog, which shows the fleet service's consequence preview before its
 * confirm button arms. Promote, demote and remove keep the direct confirm.
 */
export function NodeActionDialog({
    node,
    action,
    movingTasks,
    onClose,
}: {
    node: FleetNode
    action: FleetNodeAction
    /** Null when the node's tasks were not read. */
    movingTasks: number | null
    onClose: () => void
}) {
    const copy = NODE_ACTION_COPY[action]
    const change = useChangeNode(action)
    const swarmNodeId = node.swarmNodeId
    if (action === 'drain' || action === 'pause' || action === 'activate') {
        return (
            <NodeLifecycleDialog
                node={node}
                action={action}
                onClose={onClose}
            />
        )
    }
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`${copy.button} (${node.name})?`}
            consequence={nodeActionConsequence(action, node.name, movingTasks)}
            confirmLabel={copy.button}
            destructive={copy.destructive}
            {...(action === 'remove' ? { confirmPhrase: node.name } : {})}
            pending={change.pending}
            onConfirm={() =>
                swarmNodeId === null
                    ? undefined
                    : change.mutateAsync(swarmNodeId)
            }
        />
    )
}
