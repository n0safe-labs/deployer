'use client'

import {
    ChevronDown,
    Loader2,
    Play,
    RotateCcw,
    Square,
    XCircle,
} from 'lucide-react'
import * as React from 'react'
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
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'

import {
    DEPLOYMENT_ENVIRONMENT_VALUES,
    type DeploymentEnvironment,
} from '@deployer/contracts-common'

import {
    useCancelDeployment,
    useRollbackDeployment,
    useTriggerDeployment,
} from '@/domains/deployment/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import { formatDateTime } from '@/lib/format/date'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'

import { IdChip } from '../../../../_components/workload/CopyButton'
import { RelativeTime } from '../../../../_components/workload/RelativeTime'
import {
    cancelDialogCopy,
    rollbackToastCopy,
} from '../../../../_utils/deploy-action-copy'
import { buildTriggerSource } from '../../../../_utils/trigger-source'
import { formatDuration } from '../../../../_utils/workload'
import {
    cancellableDeployment,
    rollbackPair,
    type HeaderDeployment,
} from '../_utils/service-header'

/**
 * Deploy / Redeploy / Cancel / Rollback for one service.
 *
 * Restart, scale and per-replica stop are deliberately absent: the API has no
 * procedure for them yet (DEPLOY/CLUSTER own those). Start/stop of the service
 * itself stays the active toggle in the header, which maps to `toggleActive`.
 */
export function ServiceActions({
    projectId,
    serviceId,
    providerId,
    providerConfig,
    deployments,
    selectedEnv,
}: {
    projectId: string
    serviceId: string
    providerId?: string | null
    providerConfig?: Record<string, unknown> | null
    deployments: readonly HeaderDeployment[]
    /** The environment switcher selection; `all` falls back to production. */
    selectedEnv: string
}) {
    const canDeploy = useProjectCan(projectId, 'deployment:create')
    const canCancel = useProjectCan(projectId, 'deployment:cancel')
    const canRollback = useProjectCan(projectId, 'deployment:rollback')
    const trigger = useTriggerDeployment()
    const cancel = useCancelDeployment()
    const rollback = useRollbackDeployment()
    const [cancelOpen, setCancelOpen] = React.useState(false)
    const [rollbackOpen, setRollbackOpen] = React.useState(false)

    const running = cancellableDeployment(deployments)
    const restore = rollbackPair(deployments)
    const targetEnvironment: DeploymentEnvironment = (
        DEPLOYMENT_ENVIRONMENT_VALUES as readonly string[]
    ).includes(selectedEnv)
        ? (selectedEnv as DeploymentEnvironment)
        : 'production'

    const deploy = async () => {
        try {
            await trigger.mutateAsync({
                serviceId,
                environment: targetEnvironment,
                source: buildTriggerSource(providerId, providerConfig),
            })
            toast.success(`Deployment queued for ${targetEnvironment}`)
        } catch (err) {
            toast.error('Could not start a deployment', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    const confirmCancel = async () => {
        if (running === null) return
        try {
            await cancel.mutateAsync({ params: { id: running.id } })
            toast.success('Deployment cancelled', {
                description: cancelDialogCopy({
                    id: running.id,
                    status: running.status ?? 'pending',
                }).description,
            })
            setCancelOpen(false)
        } catch (err) {
            toast.error('Could not cancel the deployment', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    const confirmRollback = async () => {
        if (restore === null) return
        try {
            await rollback.mutateAsync({
                params: { id: restore.current.id },
                body: { targetDeploymentId: restore.target.id },
            })
            toast.success(
                rollbackToastCopy({ restoredId: restore.target.id }).title,
                {
                    description: rollbackToastCopy({
                        restoredId: restore.target.id,
                    }).description,
                }
            )
            setRollbackOpen(false)
        } catch (err) {
            toast.error('Could not roll back', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    return (
        <div className="flex flex-wrap items-center gap-2">
            {canDeploy ? (
                <Button
                    size="sm"
                    onClick={() => void deploy()}
                    disabled={trigger.isPending}
                >
                    {trigger.isPending ? (
                        <Loader2 className="mr-1.5 size-4 animate-spin" />
                    ) : (
                        <Play className="mr-1.5 size-4" />
                    )}
                    Deploy
                </Button>
            ) : null}
            {canDeploy || canCancel || canRollback ? (
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button
                            size="sm"
                            variant="outline"
                            aria-label="More deploy actions"
                        >
                            Actions <ChevronDown className="ml-1.5 size-3.5" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56">
                        <DropdownMenuLabel>
                            {targetEnvironment === 'production'
                                ? 'Production'
                                : targetEnvironment}
                        </DropdownMenuLabel>
                        {canDeploy ? (
                            <DropdownMenuItem
                                disabled={trigger.isPending}
                                onSelect={() => void deploy()}
                            >
                                <RotateCcw className="mr-2 size-4" />
                                Redeploy latest source
                            </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            disabled={!canCancel || running === null}
                            onSelect={() => {
                                if (canCancel && running !== null)
                                    setCancelOpen(true)
                            }}
                        >
                            <XCircle className="mr-2 size-4" />
                            {running === null
                                ? 'Nothing to cancel'
                                : 'Cancel running deploy…'}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            disabled={!canRollback || restore === null}
                            onSelect={() => {
                                if (canRollback && restore !== null)
                                    setRollbackOpen(true)
                            }}
                        >
                            <Square className="mr-2 size-4" />
                            {restore === null
                                ? 'No earlier version to restore'
                                : 'Roll back…'}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            ) : (
                <span className="text-muted-foreground text-xs">
                    Viewer — deploy actions are hidden.
                </span>
            )}

            <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Cancel this deployment?</DialogTitle>
                        <DialogDescription>
                            {running === null
                                ? 'There is no running deployment.'
                                : cancelDialogCopy({
                                      id: running.id,
                                      status: running.status ?? 'pending',
                                  }).description}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setCancelOpen(false)
                            }}
                        >
                            Keep it running
                        </Button>
                        <Button
                            variant="destructive"
                            disabled={cancel.isPending || running === null}
                            onClick={() => void confirmCancel()}
                        >
                            {cancel.isPending ? (
                                <Loader2 className="mr-1.5 size-4 animate-spin" />
                            ) : null}
                            Cancel deployment
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={rollbackOpen} onOpenChange={setRollbackOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            Roll back to the previous version?
                        </DialogTitle>
                        <DialogDescription>
                            {restore === null
                                ? 'There is no earlier successful deployment to restore.'
                                : 'This replaces the current run with the previous successful one. Redeploying is the way back.'}
                        </DialogDescription>
                    </DialogHeader>
                    {restore !== null ? (
                        <dl className="grid gap-2 text-sm">
                            <div className="flex items-center justify-between gap-3">
                                <dt className="text-muted-foreground">
                                    Current
                                </dt>
                                <dd className="flex items-center gap-2">
                                    <IdChip
                                        id={restore.current.id}
                                        label="Copy deployment id"
                                    />
                                    <RelativeTime
                                        value={restore.current.createdAt}
                                    />
                                </dd>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                                <dt className="text-muted-foreground">
                                    Restore
                                </dt>
                                <dd className="flex items-center gap-2">
                                    <IdChip
                                        id={restore.target.id}
                                        label="Copy deployment id"
                                    />
                                    <span
                                        className="text-muted-foreground text-xs"
                                        title={formatDateTime(
                                            restore.target.createdAt
                                        )}
                                    >
                                        {formatDuration(
                                            Math.max(
                                                0,
                                                new Date(
                                                    restore.current.createdAt ??
                                                        ''
                                                ).getTime() -
                                                    new Date(
                                                        restore.target
                                                            .createdAt ?? ''
                                                    ).getTime()
                                            )
                                        )}{' '}
                                        older
                                    </span>
                                </dd>
                            </div>
                        </dl>
                    ) : null}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setRollbackOpen(false)
                            }}
                        >
                            Keep current
                        </Button>
                        <Button
                            disabled={rollback.isPending || restore === null}
                            onClick={() => void confirmRollback()}
                        >
                            {rollback.isPending ? (
                                <Loader2 className="mr-1.5 size-4 animate-spin" />
                            ) : null}
                            Roll back
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    )
}
