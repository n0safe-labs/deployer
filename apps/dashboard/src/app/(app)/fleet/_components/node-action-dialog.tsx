'use client'

import type { FleetNode, FleetNodeAction } from '@deployer/bff-contracts'
import { ConfirmDialog } from '@deployer/ui/dashboard'

import { useChangeNode } from '@/domains/fleet/hooks'
import {
    NODE_ACTION_COPY,
    nodeActionConsequence,
} from '@/domains/fleet/models/labels'

/**
 * One confirmation for the six node lifecycle actions. Mounted only while an action is pending
 * (and keyed by it), so its mutation carries that action's own verb into the toast.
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
