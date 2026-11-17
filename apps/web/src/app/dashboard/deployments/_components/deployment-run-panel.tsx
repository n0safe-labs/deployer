'use client'

import { Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'

import type { Deployment } from '@deployer/contracts-entities'

import { EmptyState, LineSkeleton } from '@/components/dashboard'
import {
    isDeploymentId,
    useCancelDeployment,
    useDeployment,
    useRetryDeployment,
    useRollbackDeployment,
    useServiceEnvironmentSuccesses,
    useTriggerDeployment,
} from '@/domains/deployment/hooks'
import { formatDateTime } from '@/lib/format/date'

import {
    errorReason,
    InlineError,
} from '../../projects/_components/workload/WorkloadStates'
import {
    ROLLBACK_NO_TARGET,
    cancelDialogCopy,
    restartToastCopy,
    rollbackToastCopy,
} from '../../projects/_utils/deploy-action-copy'
import {
    previousSuccessfulDeployment,
    shortId,
} from '../../projects/_utils/deployment-states'
import { resolveRollbackTarget } from '../../projects/_utils/rollback'
import { deployAgainSource } from '../_utils/deployment-run'
import { DeploymentRunDetail } from './deployment-run-detail'
import type { ServiceRef } from './deployments-table'

/**
 * The one run named by `?deploymentId=`, with its own actions. It mounts only
 * when the URL names a run, so the list never fetches a run or its predecessor.
 */
export function DeploymentRunPanel({
    deploymentId,
    services,
    now,
    onClose,
    onOpenRun,
}: {
    deploymentId: string
    services: ReadonlyMap<string, ServiceRef>
    now: number
    onClose: () => void
    onOpenRun: (deploymentId: string) => void
}) {
    const usableId = isDeploymentId(deploymentId)
    const query = useDeployment(deploymentId)
    const run = query.data ?? null
    const successes = useServiceEnvironmentSuccesses(
        run?.serviceId,
        run?.environment
    )
    const previous = useMemo(
        () =>
            run === null
                ? null
                : previousSuccessfulDeployment(run, successes.data?.data ?? []),
        [run, successes.data]
    )

    const cancelDeployment = useCancelDeployment()
    const retryDeployment = useRetryDeployment()
    const rollbackDeployment = useRollbackDeployment()
    const triggerDeployment = useTriggerDeployment()
    const [cancelId, setCancelId] = useState<string | null>(null)
    const [rollbackId, setRollbackId] = useState<string | null>(null)

    const actionRows = useMemo(
        () =>
            [run, previous].filter((row): row is Deployment => row !== null),
        [previous, run]
    )
    const cancelRow = actionRows.find((row) => row.id === cancelId) ?? null
    const rollbackTarget = resolveRollbackTarget(actionRows, rollbackId)

    const actionPending =
        cancelDeployment.isPending ||
        retryDeployment.isPending ||
        rollbackDeployment.isPending ||
        triggerDeployment.isPending

    const handleRetry = (id: string) => {
        retryDeployment.mutate(
            { params: { id } },
            {
                onSuccess: (data) => {
                    const copy = restartToastCopy({ id: data.retryDeploymentId })
                    toast.success(copy.title, { description: copy.description })
                },
                onError: (err) => {
                    toast.error('Could not retry this deployment', {
                        description: errorReason(err),
                    })
                },
            }
        )
    }

    const handleCancel = () => {
        if (cancelId === null) return
        const copy = cancelDialogCopy({
            id: cancelId,
            status: cancelRow?.status ?? 'pending',
        })
        cancelDeployment.mutate(
            { params: { id: cancelId } },
            {
                onSuccess: () => {
                    toast.success('Deployment cancelled', {
                        description: copy.description,
                    })
                    setCancelId(null)
                },
                onError: (err) => {
                    toast.error('Could not cancel this deployment', {
                        description: errorReason(err),
                    })
                },
            }
        )
    }

    const handleRollback = () => {
        if (rollbackId === null || rollbackTarget === null) return
        const copy = rollbackToastCopy({ restoredId: rollbackTarget.id })
        rollbackDeployment.mutate(
            {
                params: { id: rollbackId },
                body: { targetDeploymentId: rollbackTarget.id },
            },
            {
                onSuccess: () => {
                    toast.success(copy.title, { description: copy.description })
                    setRollbackId(null)
                },
                onError: (err) => {
                    toast.error('Could not roll back', {
                        description: errorReason(err),
                    })
                },
            }
        )
    }

    const handleDeployAgain = (target: Deployment) => {
        const plan = deployAgainSource(target)
        if (!plan.ok) return
        triggerDeployment.mutate(
            {
                serviceId: target.serviceId,
                environment: target.environment,
                source: plan.source,
            },
            {
                onSuccess: (data) => {
                    toast.success('Deployment queued', {
                        description: `Run ${shortId(data.deploymentId)} is building from the source recorded by run ${shortId(target.id)}. The earlier runs and their logs stay.`,
                    })
                    onOpenRun(data.deploymentId)
                },
                onError: (err) => {
                    toast.error('Could not deploy this source again', {
                        description: errorReason(err),
                    })
                },
            }
        )
    }

    if (!usableId) return <RunNotFound id={deploymentId} onClose={onClose} />

    if (query.isError)
        return (
            <InlineError
                title="Could not load this run"
                error={query.error}
                onRetry={() => void query.refetch()}
            />
        )

    if (run === null)
        return query.isLoading ? (
            <Card>
                <CardContent className="pt-4">
                    <LineSkeleton lines={4} label="Loading the run" />
                </CardContent>
            </Card>
        ) : (
            <RunNotFound id={deploymentId} onClose={onClose} />
        )

    return (
        <>
            <DeploymentRunDetail
                run={run}
                service={services.get(run.serviceId) ?? null}
                previous={previous}
                previousState={
                    successes.isError
                        ? 'error'
                        : successes.isLoading
                          ? 'loading'
                          : 'ready'
                }
                now={now}
                actionPending={actionPending}
                onClose={onClose}
                onCancel={setCancelId}
                onRetry={handleRetry}
                onRollback={setRollbackId}
                onDeployAgain={handleDeployAgain}
            />

            <Dialog
                open={cancelId !== null}
                onOpenChange={(open) => {
                    if (!open) setCancelId(null)
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Cancel this deployment?</DialogTitle>
                        <DialogDescription>
                            {cancelRow === null
                                ? 'This run is no longer available.'
                                : `Run ${shortId(cancelRow.id)} of ${services.get(cancelRow.serviceId)?.name ?? shortId(cancelRow.serviceId)} in ${cancelRow.environment}. ${cancelDialogCopy({ id: cancelRow.id, status: cancelRow.status }).description}`}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setCancelId(null)
                            }}
                        >
                            Keep it running
                        </Button>
                        <Button
                            variant="destructive"
                            disabled={cancelDeployment.isPending}
                            onClick={handleCancel}
                        >
                            Cancel deployment
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog
                open={rollbackId !== null}
                onOpenChange={(open) => {
                    if (!open) setRollbackId(null)
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Roll back this deployment?</DialogTitle>
                        <DialogDescription>
                            {rollbackTarget === null
                                ? ROLLBACK_NO_TARGET
                                : `This replaces run ${shortId(rollbackId ?? '')} in ${rollbackTarget.environment} with run ${shortId(rollbackTarget.id)}, last started ${formatDateTime(rollbackTarget.createdAt)}.`}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setRollbackId(null)
                            }}
                        >
                            Keep current
                        </Button>
                        <Button
                            disabled={
                                rollbackDeployment.isPending ||
                                rollbackTarget === null
                            }
                            onClick={handleRollback}
                        >
                            Roll back
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}

function RunNotFound({ id, onClose }: { id: string; onClose: () => void }) {
    return (
        <EmptyState
            icon={Search}
            title="Run not found"
            description={`No deployment ${id} is available to you. It may belong to another project, or the id in the URL is wrong.`}
            action={{ label: 'Back to runs', onClick: onClose }}
            compact
        />
    )
}
