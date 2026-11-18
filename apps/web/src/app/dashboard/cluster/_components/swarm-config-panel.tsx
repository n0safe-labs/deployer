'use client'

/**
 * SwarmConfigPanel — live "Swarm participation" editor on the Cluster page.
 * Reads the participation view (mode/policy/engine state/join tokens) and
 * lets the operator change how THIS node participates, then persists +
 * converges via cluster.setSwarmConfig.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, LogOut, Save } from 'lucide-react'
import { useMemo, useState } from 'react'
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
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import {
    SwarmParticipationForm,
    draftToInput,
    participationDraftFromView,
    type SwarmParticipationDraft,
} from '@deployer/ui/components/setup/swarm-participation-form'

import { clusterEndpoints } from '@/domains/cluster/endpoints'
import { useSetSwarmConfig, useSwarmConfig } from '@/domains/cluster/hooks'
import { useIsPlatformAdmin } from '@/lib/access/platform-role'
import { orpc } from '@/lib/orpc'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

export function SwarmConfigPanel() {
    const { data: view, isPending, error, refetch } = useSwarmConfig()
    const setConfig = useSetSwarmConfig()
    const canManage = useIsPlatformAdmin()
    const queryClient = useQueryClient()
    const [leaving, setLeaving] = useState(false)
    const leave = useMutation(
        orpc.cluster.leaveSwarm.mutationOptions({
            onSuccess: () => {
                void queryClient.invalidateQueries({
                    queryKey: clusterEndpoints.swarmConfig.get.queryKey({
                        input: {},
                    }),
                })
                void queryClient.invalidateQueries({
                    queryKey: clusterEndpoints.getSnapshot.queryKey({
                        input: {},
                    }),
                })
                toast.success('This engine left the swarm')
                setLeaving(false)
            },
            onError: (err) => {
                toast.error('Could not leave the swarm', {
                    description: getErrorMessage(
                        err,
                        'The API did not answer.'
                    ),
                })
            },
        })
    )
    // The user's edits (or the last saved view); until then the draft is derived from the server view.
    const [edited, setDraft] = useState<SwarmParticipationDraft | null>(null)
    const [confirming, setConfirming] = useState(false)
    const serverDraft = useMemo(
        () => (view ? participationDraftFromView(view) : null),
        [view]
    )
    const draft = edited ?? serverDraft
    const engineState = view?.engineState

    const dirty =
        view && draft
            ? JSON.stringify(participationDraftFromView(view)) !==
              JSON.stringify(draft)
            : false

    const save = () => {
        if (!draft) return
        setConfirming(false)
        setConfig.mutate(draftToInput(draft), {
            onSuccess: (updated) => {
                setDraft(participationDraftFromView(updated))
                void queryClient.invalidateQueries({
                    queryKey: clusterEndpoints.swarmConfig.get.queryKey({
                        input: {},
                    }),
                })
                void queryClient.invalidateQueries({
                    queryKey: clusterEndpoints.getSnapshot.queryKey({
                        input: {},
                    }),
                })
                toast.success('Swarm participation updated')
            },
            onError: (err) =>
                toast.error(
                    err instanceof Error
                        ? err.message
                        : 'Failed to update swarm participation'
                ),
        })
    }

    return (
        <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <Badge
                            variant="outline"
                            className="font-mono text-[10px]"
                        >
                            SWARM
                        </Badge>
                        Swarm participation
                    </CardTitle>
                    <CardDescription className="text-sm">
                        How THIS node takes part in the cluster: create a new
                        swarm or join an existing one, and the policy for
                        electing the master. It affects only this node; other
                        nodes are changed from their own console.
                    </CardDescription>
                </div>
                {view && (
                    <Badge
                        variant={
                            view.engineState === 'active'
                                ? 'default'
                                : 'secondary'
                        }
                    >
                        engine: {view.engineState}
                    </Badge>
                )}
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                {isPending ? (
                    <Skeleton aria-busy="true" className="h-32 w-full" />
                ) : error ? (
                    <div
                        role="alert"
                        className="text-destructive flex items-center gap-3 text-sm"
                    >
                        <span>
                            Unable to load swarm configuration —{' '}
                            {error instanceof Error
                                ? error.message
                                : 'unknown error'}
                        </span>
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void refetch()}
                        >
                            Retry
                        </Button>
                    </div>
                ) : !canManage ? (
                    <div className="flex flex-col gap-2 text-sm">
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
                            <dt className="text-muted-foreground">Mode</dt>
                            <dd>{view.participation.mode}</dd>
                            <dt className="text-muted-foreground">
                                Node policy
                            </dt>
                            <dd>{view.participation.policy}</dd>
                            <dt className="text-muted-foreground">Role</dt>
                            <dd>{view.role}</dd>
                            <dt className="text-muted-foreground">
                                Availability
                            </dt>
                            <dd>{view.availability}</dd>
                            <dt className="text-muted-foreground">
                                Nodes / managers
                            </dt>
                            <dd>
                                {view.nodeCount} / {view.managerCount}
                            </dd>
                        </dl>
                        <p className="bg-muted/40 text-muted-foreground rounded-md px-3 py-2 text-xs">
                            {view.resolveNote}
                        </p>
                        <p className="text-muted-foreground text-xs">
                            Read-only: only platform administrators can change
                            how this node participates in the cluster.
                        </p>
                    </div>
                ) : draft ? (
                    <>
                        <SwarmParticipationForm
                            initial={draft}
                            policies={view.policies}
                            onChange={setDraft}
                            status={{
                                setupDone: view.setupDone,
                                engineState: view.engineState,
                                role: view.role,
                                availability: view.availability,
                                nodeCount: view.nodeCount,
                                managerCount: view.managerCount,
                            }}
                        />
                        <p className="bg-muted/40 text-muted-foreground rounded-md px-3 py-2 text-xs">
                            {view.resolveNote}
                        </p>
                        <div className="flex items-center justify-end gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setDraft(participationDraftFromView(view))
                                }}
                                disabled={!dirty || setConfig.isPending}
                            >
                                Reset
                            </Button>
                            <Button
                                size="sm"
                                onClick={() => {
                                    setConfirming(true)
                                }}
                                disabled={!dirty || setConfig.isPending}
                                className="gap-2"
                            >
                                {setConfig.isPending ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                    <Save className="h-3.5 w-3.5" />
                                )}
                                Apply changes
                            </Button>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                            <p className="text-muted-foreground text-xs">
                                Leaving only affects this node. Its tasks move
                                elsewhere and it stops taking part in the
                                cluster; other nodes are untouched.
                            </p>
                            <Button
                                variant="outline"
                                size="sm"
                                className="text-destructive gap-1.5"
                                disabled={
                                    leave.isPending || setConfig.isPending
                                }
                                onClick={() => {
                                    setLeaving(true)
                                }}
                            >
                                <LogOut className="h-3.5 w-3.5" /> Leave swarm…
                            </Button>
                        </div>
                        <Dialog open={leaving} onOpenChange={setLeaving}>
                            <DialogContent>
                                <DialogHeader>
                                    <DialogTitle>
                                        Make this engine leave the swarm?
                                    </DialogTitle>
                                    <DialogDescription>
                                        {engineState === 'inactive'
                                            ? 'This engine is not in a swarm, so the API reports nothing to leave without calling the engine.'
                                            : engineState === 'pending'
                                              ? 'This engine is still joining (pending). The API leaves anyway: a join in flight still owns engine state, so pending is not treated as “nothing to do”.'
                                              : 'The engine leaves the cluster. Its tasks are rescheduled on other nodes, and if it is a manager the manager count (and so quorum) drops.'}
                                    </DialogDescription>
                                </DialogHeader>
                                <DialogFooter>
                                    <Button
                                        variant="outline"
                                        onClick={() => {
                                            setLeaving(false)
                                        }}
                                    >
                                        Cancel
                                    </Button>
                                    <Button
                                        variant="destructive"
                                        disabled={leave.isPending}
                                        onClick={() => {
                                            leave.mutate({ force: false })
                                        }}
                                    >
                                        {leave.isPending
                                            ? 'Leaving…'
                                            : 'Leave swarm'}
                                    </Button>
                                </DialogFooter>
                            </DialogContent>
                        </Dialog>
                        <Dialog open={confirming} onOpenChange={setConfirming}>
                            <DialogContent>
                                <DialogHeader>
                                    <DialogTitle>
                                        Apply swarm participation changes?
                                    </DialogTitle>
                                    <DialogDescription>
                                        The change is saved and applied to the
                                        Swarm engine on this node right away. If
                                        it makes this node leave or re-join a
                                        swarm, the tasks running here may be
                                        rescheduled on other nodes and the
                                        managers count (and so quorum) may
                                        change. Other nodes are not touched.
                                    </DialogDescription>
                                </DialogHeader>
                                <DialogFooter>
                                    <Button
                                        variant="outline"
                                        onClick={() => {
                                            setConfirming(false)
                                        }}
                                    >
                                        Cancel
                                    </Button>
                                    <Button onClick={save}>
                                        Apply changes
                                    </Button>
                                </DialogFooter>
                            </DialogContent>
                        </Dialog>
                    </>
                ) : null}
            </CardContent>
        </Card>
    )
}
