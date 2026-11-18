'use client'

import { toast } from 'sonner'

import { DecisionDialog } from '@/components/forms'
import {
    useActivateClusterNode,
    useClusterTasks,
    useDemoteClusterNode,
    useDrainClusterNode,
    usePauseClusterNode,
    usePromoteClusterNode,
    useRemoveClusterNode,
} from '@/domains/cluster/hooks'
import { useCan } from '@/lib/access/permissions'

import {
    lifecycleConfirmation,
    movingTaskCount,
    refusalReason,
    type DrainTarget,
    type LifecycleNode,
    type NodeLifecycleAction,
} from '../_utils/node-lifecycle-guard'
import { nodeLabel, type NodeRow } from '../_utils/node-row'

export interface PendingNodeAction {
    node: LifecycleNode
    action: NodeLifecycleAction
}

const TITLE: Record<NodeLifecycleAction, string> = {
    drain: 'Drain',
    pause: 'Pause',
    activate: 'Activate',
    promote: 'Promote',
    demote: 'Demote',
    remove: 'Delete',
}

/**
 * One confirmation for the six Swarm node lifecycle writes. Shows the manager
 * count before/after and the moving task count, refuses the last manager, and
 * refuses removal while tasks still run (the API would drain them, but the
 * operator should see why that is not "safe" yet).
 */
export function NodeLifecycleDialog({
    pending,
    allNodes,
    rows,
    allocationsKnown,
    onClose,
}: {
    pending: PendingNodeAction | null
    allNodes: readonly LifecycleNode[]
    /** Every registered node, for the drain destination's headroom. */
    rows: readonly NodeRow[]
    /** When the allocation read failed, no destination can be claimed. */
    allocationsKnown: boolean
    onClose: () => void
}) {
    if (pending === null) return null
    return (
        <NodeLifecycleDialogBody
            key={`${pending.node.nodeId}:${pending.action}`}
            pending={pending}
            allNodes={allNodes}
            rows={rows}
            allocationsKnown={allocationsKnown}
            onClose={onClose}
        />
    )
}

function NodeLifecycleDialogBody({
    pending,
    allNodes,
    rows,
    allocationsKnown,
    onClose,
}: {
    pending: PendingNodeAction
    allNodes: readonly LifecycleNode[]
    rows: readonly NodeRow[]
    allocationsKnown: boolean
    onClose: () => void
}) {
    const canManage = useCan('node:operate')
    const drain = useDrainClusterNode()
    const activate = useActivateClusterNode()
    const pause = usePauseClusterNode()
    const promote = usePromoteClusterNode()
    const demote = useDemoteClusterNode()
    const remove = useRemoveClusterNode()
    const tasks = useClusterTasks(
        { nodeId: pending.node.nodeId },
        { enabled: canManage }
    )

    const moving = movingTaskCount(tasks.data ?? [])
    // `undefined` means the headroom is unknown (the allocation read failed),
    // which is not the same as "no node has room": only the second refuses.
    const drainTargets: DrainTarget[] | undefined = allocationsKnown
        ? rows
              .filter((row) => row.swarmNodeId !== pending.node.nodeId)
              .map((row) => ({
                  name: nodeLabel(row),
                  cpuHeadroomMillicores: row.ledger.headroom.cpuMillicores,
                  memoryHeadroomMb: row.ledger.headroom.memoryMb,
              }))
        : undefined
    const confirmation = lifecycleConfirmation(
        pending.action,
        pending.node,
        allNodes,
        moving,
        drainTargets
    )
    const refusal = refusalReason(
        pending.action,
        confirmation,
        pending.node,
        moving
    )
    const name = pending.node.hostname || pending.node.nodeId.slice(0, 12)
    const isPending =
        drain.isPending ||
        activate.isPending ||
        pause.isPending ||
        promote.isPending ||
        demote.isPending ||
        remove.isPending

    const run = async () => {
        const params = { nodeId: pending.node.nodeId }
        switch (pending.action) {
            case 'drain':
                await drain.mutateAsync({ params })
                break
            case 'pause':
                await pause.mutateAsync({ params })
                break
            case 'activate':
                await activate.mutateAsync({ params })
                break
            case 'promote':
                await promote.mutateAsync({ params })
                break
            case 'demote':
                await demote.mutateAsync({ params })
                break
            case 'remove':
                await remove.mutateAsync({ params, body: {} })
                break
        }
        if (pending.action === 'drain' && moving > 0)
            toast.success(
                `Draining ${name}: ${String(moving)} running ${moving === 1 ? 'task is' : 'tasks are'} still moving off it.`
            )
        else
            toast.success(
                `${TITLE[pending.action]} ${pending.action === 'promote' || pending.action === 'demote' ? 'applied to ' : 'requested for '}${name}`
            )
        onClose()
    }

    const tasksNote = tasks.isError
        ? 'The node’s tasks could not be read, so the task count is unknown. The action still uses the API’s own guard.'
        : tasks.isPending
          ? 'Reading tasks scheduled on this node…'
          : null

    return (
        <DecisionDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            level={confirmation.requiresTypedName ? 'typed' : 'consequence'}
            title={confirmation.title}
            objectName={name}
            confirmLabel={confirmation.confirmLabel}
            consequence={[
                confirmation.consequence,
                pending.action === 'drain' && !allocationsKnown
                    ? 'The fleet’s allocations could not be read, so destination headroom was not checked.'
                    : null,
                tasksNote,
            ]
                .filter((part): part is string => part !== null)
                .join(' ')}
            blockedReason={
                canManage
                    ? refusal
                    : 'Operating a node needs the node:operate capability.'
            }
            pending={isPending}
            onConfirm={run}
        />
    )
}
