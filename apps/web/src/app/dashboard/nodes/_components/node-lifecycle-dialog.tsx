'use client'

import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'

import {
    useActivateClusterNode,
    useClusterTasks,
    useDemoteClusterNode,
    useDrainClusterNode,
    usePauseClusterNode,
    usePromoteClusterNode,
    useRemoveClusterNode,
} from '@/domains/cluster/hooks'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'
import { getErrorMessage, isDefinedORPCError } from '@/lib/orpc/typed-errors'

import {
    lifecycleConfirmation,
    movingTaskCount,
    refusalReason,
    type LifecycleNode,
    type NodeLifecycleAction,
} from '../_utils/node-lifecycle-guard'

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
    remove: 'Remove',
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
    onClose,
}: {
    pending: PendingNodeAction | null
    allNodes: readonly LifecycleNode[]
    onClose: () => void
}) {
    if (pending === null) return null
    return (
        <NodeLifecycleDialogBody
            key={`${pending.node.nodeId}:${pending.action}`}
            pending={pending}
            allNodes={allNodes}
            onClose={onClose}
        />
    )
}

function NodeLifecycleDialogBody({
    pending,
    allNodes,
    onClose,
}: {
    pending: PendingNodeAction
    allNodes: readonly LifecycleNode[]
    onClose: () => void
}) {
    const canManage = useIsPlatformAdmin()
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
    const [typed, setTyped] = useState('')

    const moving = movingTaskCount(tasks.data ?? [])
    const confirmation = lifecycleConfirmation(
        pending.action,
        pending.node,
        allNodes,
        moving
    )
    const refusal = refusalReason(
        pending.action,
        confirmation,
        pending.node,
        moving
    )
    const name = pending.node.hostname || pending.node.nodeId.slice(0, 12)
    const typedMatches = typed.trim() === name
    const blocked =
        confirmation.blocked ||
        (confirmation.requiresTypedName && !typedMatches)
    const isPending =
        drain.isPending ||
        activate.isPending ||
        pause.isPending ||
        promote.isPending ||
        demote.isPending ||
        remove.isPending

    const run = async () => {
        const params = { nodeId: pending.node.nodeId }
        let failedStages: { step: string; detail: string | null }[] = []
        try {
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
                case 'remove': {
                    const result = await remove.mutateAsync({
                        params,
                        body: {},
                    })
                    // The saga reports cleanup it could not finish (mesh revoke,
                    // row cleanup) instead of failing the removal. Say so.
                    failedStages = result.stages
                        .filter((stage) => stage.status === 'failed')
                        .map((stage) => ({
                            step: stage.step,
                            detail: stage.detail,
                        }))
                    break
                }
            }
            if (failedStages.length > 0) {
                toast.warning(`${TITLE[pending.action]} ${name} completed`, {
                    description: failedStages
                        .map(
                            (stage) =>
                                `${stage.step}: ${stage.detail ?? 'failed'}`
                        )
                        .join(' · '),
                })
            } else if (pending.action === 'drain' && moving > 0)
                toast.success(
                    `Draining ${name}: ${String(moving)} running ${moving === 1 ? 'task is' : 'tasks are'} still moving off it.`
                )
            else
                toast.success(
                    `${TITLE[pending.action]} ${pending.action === 'promote' || pending.action === 'demote' ? 'applied to ' : 'requested for '}${name}`
                )
            onClose()
        } catch (error) {
            toast.error(`Could not ${pending.action} ${name}`, {
                description: isDefinedORPCError(error)
                    ? getErrorMessage(error)
                    : error instanceof Error
                      ? error.message
                      : 'The API did not answer.',
            })
        }
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{confirmation.title}</DialogTitle>
                    <DialogDescription>
                        {confirmation.consequence}
                    </DialogDescription>
                </DialogHeader>

                {tasks.isError ? (
                    <p className="text-muted-foreground text-xs">
                        The node&apos;s tasks could not be read, so the task
                        count is unknown. The action still uses the API&apos;s
                        own guard.
                    </p>
                ) : tasks.isPending ? (
                    <p className="text-muted-foreground text-xs">
                        Reading tasks scheduled on this node…
                    </p>
                ) : null}

                {refusal !== null ? (
                    <Alert variant="destructive">
                        <TriangleAlert className="size-4" />
                        <AlertTitle>Refused</AlertTitle>
                        <AlertDescription>{refusal}</AlertDescription>
                    </Alert>
                ) : null}

                {confirmation.requiresTypedName && !confirmation.blocked ? (
                    <div className="space-y-2">
                        <Label htmlFor="node-remove-name">
                            Type <span className="font-mono">{name}</span> to
                            confirm
                        </Label>
                        <Input
                            id="node-remove-name"
                            value={typed}
                            onChange={(event) => {
                                setTyped(event.target.value)
                            }}
                            autoComplete="off"
                        />
                    </div>
                ) : null}

                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        disabled={blocked || isPending || !canManage}
                        onClick={() => {
                            void run()
                        }}
                    >
                        {isPending ? 'Working…' : confirmation.confirmLabel}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
