'use client'

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal, RotateCcw, Scale, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'

import { clusterEndpoints } from '@/domains/cluster/endpoints'
import { orpc } from '@/lib/orpc'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

export interface SwarmServiceActionTarget {
    id: string
    name: string
    mode: 'global' | 'replicated'
    replicas: number | null
    runningTasks: number
}

type Action = 'scale' | 'rollback' | 'remove'

/**
 * Per-service Swarm writes. Scale is only offered for a replicated service:
 * a global service runs one task per node, and the API refuses to scale it
 * rather than silently rewriting its mode. Every write is confirmed, and the
 * API's refusal message is shown instead of a generic failure.
 */
export function SwarmServiceActions({
    service,
    disabled,
}: {
    service: SwarmServiceActionTarget
    disabled: boolean
}) {
    const queryClient = useQueryClient()
    const [action, setAction] = useState<Action | null>(null)
    const [replicas, setReplicas] = useState('0')
    const [typed, setTyped] = useState('')

    const invalidate = () => {
        void queryClient.invalidateQueries({
            queryKey: clusterEndpoints.services.list.queryKey({ input: {} }),
        })
        void queryClient.invalidateQueries({
            queryKey: clusterEndpoints.tasks.list.queryKey({
                input: { query: { serviceId: undefined, nodeId: undefined } },
            }),
        })
        void queryClient.invalidateQueries({
            queryKey: clusterEndpoints.getSnapshot.queryKey({ input: {} }),
        })
    }

    const scale = useMutation(
        orpc.cluster.scaleService.mutationOptions({ onSuccess: invalidate })
    )
    const rollback = useMutation(
        orpc.cluster.rollbackService.mutationOptions({ onSuccess: invalidate })
    )
    const remove = useMutation(
        orpc.cluster.removeService.mutationOptions({ onSuccess: invalidate })
    )
    const pending = scale.isPending || rollback.isPending || remove.isPending

    const close = () => {
        setAction(null)
        setTyped('')
    }

    const open = (next: Action) => {
        if (next === 'scale') setReplicas(String(service.replicas ?? 0))
        setTyped('')
        setAction(next)
    }

    const runScale = async () => {
        try {
            const result = await scale.mutateAsync({
                params: { serviceId: service.id },
                body: { replicas: Number(replicas) },
            })
            toast.success(
                `${service.name} scaled to ${String(result.replicas)} replica${result.replicas === 1 ? '' : 's'}`
            )
            close()
        } catch (error) {
            toast.error(`Could not scale ${service.name}`, {
                description: getErrorMessage(error, 'The API did not answer.'),
            })
        }
    }

    const runRollback = async () => {
        try {
            const result = await rollback.mutateAsync({
                params: { serviceId: service.id },
            })
            if (result.rolledBack) {
                toast.success(`${service.name} rolled back`)
            } else {
                toast.warning(
                    `${service.name} was not rolled back: the engine reported no spec change`
                )
            }
            close()
        } catch (error) {
            toast.error(`Could not roll back ${service.name}`, {
                description: getErrorMessage(error, 'The API did not answer.'),
            })
        }
    }

    const runRemove = async () => {
        try {
            await remove.mutateAsync({
                // The ops builder requires an `id` alongside the path's
                // `serviceId`; the route only reads `serviceId`, and both name
                // the same service.
                params: { id: service.id, serviceId: service.id },
            })
            toast.success(`${service.name} removed from the swarm`)
            close()
        } catch (error) {
            toast.error(`Could not remove ${service.name}`, {
                description: getErrorMessage(error, 'The API did not answer.'),
            })
        }
    }

    const isGlobal = service.mode === 'global'
    const typedMatches = typed.trim() === service.name

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Actions for ${service.name}`}
                        disabled={disabled || pending}
                    >
                        <MoreHorizontal />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem
                        disabled={isGlobal}
                        title={
                            isGlobal
                                ? 'A global service runs one task per node; the API refuses to scale it instead of switching it to replicated.'
                                : 'Change the target replica count'
                        }
                        onSelect={() => {
                            open('scale')
                        }}
                    >
                        <Scale /> Scale…
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        onSelect={() => {
                            open('rollback')
                        }}
                    >
                        <RotateCcw /> Roll back to previous spec…
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onSelect={() => {
                            open('remove')
                        }}
                    >
                        <Trash2 /> Remove service…
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>

            <Dialog
                open={action === 'scale'}
                onOpenChange={(open) => {
                    if (!open) close()
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            Scale {service.name} to how many replicas?
                        </DialogTitle>
                        <DialogDescription>
                            Docker starts or stops tasks until the service has
                            this many. 0 keeps the service defined but stops it.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2">
                        <Label htmlFor={`scale-${service.id}`}>Replicas</Label>
                        <Input
                            id={`scale-${service.id}`}
                            type="number"
                            min={0}
                            value={replicas}
                            onChange={(event) => {
                                setReplicas(event.target.value)
                            }}
                        />
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={close}>
                            Cancel
                        </Button>
                        <Button
                            disabled={
                                scale.isPending ||
                                replicas.trim() === '' ||
                                !Number.isInteger(Number(replicas)) ||
                                Number(replicas) < 0
                            }
                            onClick={() => {
                                void runScale()
                            }}
                        >
                            {scale.isPending
                                ? 'Scaling…'
                                : `Scale to ${replicas || '0'}`}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog
                open={action === 'rollback'}
                onOpenChange={(open) => {
                    if (!open) close()
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Roll back {service.name}?</DialogTitle>
                        <DialogDescription>
                            The service is updated back to its previous spec, so
                            its tasks are recreated with the earlier image and
                            settings. The API reports whether the engine's spec
                            version actually advanced.
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={close}>
                            Cancel
                        </Button>
                        <Button
                            disabled={rollback.isPending}
                            onClick={() => {
                                void runRollback()
                            }}
                        >
                            {rollback.isPending
                                ? 'Rolling back…'
                                : 'Roll back service'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog
                open={action === 'remove'}
                onOpenChange={(open) => {
                    if (!open) close()
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            Remove {service.name} from the swarm?
                        </DialogTitle>
                        <DialogDescription>
                            The service is deleted and its{' '}
                            {service.runningTasks} running task
                            {service.runningTasks === 1 ? '' : 's'} stop. This
                            cannot be undone from this screen.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-2">
                        <Label htmlFor={`remove-${service.id}`}>
                            Type{' '}
                            <span className="font-mono">{service.name}</span> to
                            confirm
                        </Label>
                        <Input
                            id={`remove-${service.id}`}
                            autoComplete="off"
                            value={typed}
                            onChange={(event) => {
                                setTyped(event.target.value)
                            }}
                        />
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={close}>
                            Cancel
                        </Button>
                        <Button
                            variant="destructive"
                            disabled={remove.isPending || !typedMatches}
                            onClick={() => {
                                void runRemove()
                            }}
                        >
                            {remove.isPending ? 'Removing…' : 'Remove service'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}
