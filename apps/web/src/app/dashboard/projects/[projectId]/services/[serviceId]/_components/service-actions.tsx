'use client'

import {
    ArrowUpRight,
    ChevronDown,
    Copy,
    Loader2,
    Play,
    Power,
    Square,
    XCircle,
} from 'lucide-react'
import * as React from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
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

import { Time } from '@/components/dashboard/relative-time'
import { DecisionDialog } from '@/components/forms/decision-dialog'
import { useServiceConfigDirty } from '@/domains/deployment/config-dirty'
import {
    useCancelDeployment,
    useRollbackDeployment,
    useTriggerDeployment,
} from '@/domains/deployment/hooks'
import { useProjectServiceEnvironmentLinks } from '@/domains/project/hooks'
import { useToggleServiceActive } from '@/domains/service/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import { formatDateTime } from '@/lib/format/date'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardDeployments,
    AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral,
} from '@/routes'

import { IdChip } from '../../../../_components/workload/CopyButton'
import {
    cancelDialogCopy,
    rollbackToastCopy,
} from '../../../../_utils/deploy-action-copy'
import { buildTriggerSource } from '../../../../_utils/trigger-source'
import { formatDuration } from '../../../../_utils/workload'
import {
    describeDeploySource,
    unsavedConfigWarning,
    type DeploySourceKind,
} from '../_utils/deploy-confirm'
import {
    cancellableDeployment,
    commitLabel,
    latestSuccessful,
    resolveDeployTarget,
    rollbackPair,
    type HeaderDeployment,
} from '../_utils/service-header'

const SOURCE_KIND_WORD: Record<DeploySourceKind, string> = {
    commit: 'Commit',
    image: 'Image',
    upload: 'Upload',
    custom: 'Source',
}

/** A run this gesture started, so the operator never has to go find it. */
interface StartedRun {
    deploymentId: string
    status: string
    environmentName: string
}

/**
 * Deploy / Cancel / Rollback for one service.
 *
 * Deploy is a decision, never a background click: the confirm names the service,
 * the target environment, the source that will be built and the previous
 * successful run in that environment, and it says when the configuration buffer
 * has edits it will not ship. The trigger's returned run id becomes a chip with
 * View and Cancel.
 *
 * Restart, scale and per-replica stop are deliberately absent: the API has no
 * procedure for them yet (DEPLOY/CLUSTER own those). Start/stop of the service
 * itself stays the active toggle in the header, which maps to `toggleActive`.
 */
export function ServiceActions({
    projectId,
    serviceId,
    serviceName,
    providerId,
    providerConfig,
    deployments,
    selectedEnv,
    isActive = true,
    replicaCount = 0,
    canToggleActive = false,
    connectionUrl = null,
}: {
    projectId: string
    serviceId: string
    serviceName: string
    providerId?: string | null
    providerConfig?: Record<string, unknown> | null
    deployments: readonly HeaderDeployment[]
    /** The environment switcher selection; `all` means no single target. */
    selectedEnv: string
    /** The service switch, so `Switch off…` can name what it stops. */
    isActive?: boolean
    replicaCount?: number
    canToggleActive?: boolean
    /** The URL the evidence line shows; `Copy connection info` copies the same value. */
    connectionUrl?: string | null
}) {
    const canDeploy = useProjectCan(projectId, 'deployment:create')
    const canCancel = useProjectCan(projectId, 'deployment:cancel')
    const canRollback = useProjectCan(projectId, 'deployment:rollback')
    const trigger = useTriggerDeployment()
    const cancel = useCancelDeployment()
    const rollback = useRollbackDeployment()
    const toggleActive = useToggleServiceActive()
    const [deployOpen, setDeployOpen] = React.useState(false)
    const [cancelOpen, setCancelOpen] = React.useState(false)
    const [rollbackOpen, setRollbackOpen] = React.useState(false)
    const [switchOffOpen, setSwitchOffOpen] = React.useState(false)
    const [startedRun, setStartedRun] = React.useState<StartedRun | null>(null)
    const [cancelRequested, setCancelRequested] = React.useState(false)

    const { data: envLinksData } = useProjectServiceEnvironmentLinks(projectId)
    const dirtyCount = useServiceConfigDirty(serviceId)

    const running = cancellableDeployment(deployments)
    const restore = rollbackPair(deployments)
    // The switcher names an environment; its ROW is what the trigger sends, so a
    // custom `qa` is deployable. A selection with no row and no legacy name (or
    // `all`) has no target: never substitute a default environment.
    const target = resolveDeployTarget(
        selectedEnv,
        envLinksData?.links ?? [],
        serviceId
    )
    const blockedReason = target.blockedReason
    const targetLabel = target.name
    // Same service, same environment — `deployments` is already env-scoped.
    const previousSuccess = latestSuccessful(deployments)
    const previousCommit = commitLabel(previousSuccess)
    const source = buildTriggerSource(providerId, providerConfig)
    const sourceDescription = describeDeploySource(source)
    const dirtyWarning = unsavedConfigWarning(dirtyCount)
    const confirmLabel =
        dirtyWarning === null
            ? targetLabel === null
                ? 'Deploy'
                : `Deploy to ${targetLabel}`
            : 'Deploy saved config'

    const deploy = async () => {
        if (target.name === null) return
        const request =
            target.environmentId !== null
                ? { environmentId: target.environmentId }
                : target.environment !== null
                  ? { environment: target.environment }
                  : null
        if (request === null) return
        try {
            const run = await trigger.mutateAsync({
                serviceId,
                ...request,
                source,
            })
            setStartedRun({
                deploymentId: run.deploymentId,
                status: run.status,
                environmentName: target.name,
            })
            setCancelRequested(false)
            setDeployOpen(false)
            toast.success(`Deployment queued for ${target.name}`, {
                description: run.message,
            })
        } catch (err) {
            toast.error('Could not start a deployment', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    const cancelStartedRun = async () => {
        if (startedRun === null) return
        try {
            await cancel.mutateAsync({
                params: { id: startedRun.deploymentId },
            })
            setCancelRequested(true)
            toast.success(
                `Cancellation requested for ${startedRun.deploymentId.slice(0, 8)}`
            )
        } catch (err) {
            toast.error('Could not cancel that run', {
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

    const setActive = async (next: boolean) => {
        await toggleActive.mutateAsync({
            params: { id: serviceId },
            body: { isActive: next },
        })
        toast.success(next ? 'Service activated' : 'Service deactivated', {
            description: next
                ? 'The service will be scheduled on the next deploy.'
                : replicaCount > 0
                  ? `Stopped ${String(replicaCount)} running ${replicaCount === 1 ? 'replica' : 'replicas'}.`
                  : 'No replica was running.',
        })
    }

    const switchOn = async () => {
        try {
            await setActive(true)
        } catch (err) {
            toast.error('Could not switch the service on', {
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
                    onClick={() => {
                        setDeployOpen(true)
                    }}
                    disabled={trigger.isPending || target.name === null}
                    title={blockedReason ?? undefined}
                >
                    {trigger.isPending ? (
                        <Loader2 className="mr-1.5 size-4 animate-spin" />
                    ) : (
                        <Play className="mr-1.5 size-4" />
                    )}
                    {targetLabel === null
                        ? 'Choose environment…'
                        : `Deploy to ${targetLabel}`}
                </Button>
            ) : null}
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button
                        size="sm"
                        variant="outline"
                        aria-label="More service actions"
                    >
                        Actions <ChevronDown className="ml-1.5 size-3.5" />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuLabel>
                        {targetLabel ?? 'All environments'}
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        disabled={connectionUrl === null}
                        onSelect={() => {
                            if (connectionUrl === null) return
                            void navigator.clipboard
                                .writeText(connectionUrl)
                                .then(() => {
                                    toast.success('Connection URL copied')
                                })
                        }}
                    >
                        <Copy className="mr-2 size-4" />
                        {connectionUrl === null
                            ? 'No URL to copy'
                            : 'Copy connection info'}
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                        <AuthDashboardDeployments.Link
                            search={{
                                service: serviceId,
                                ...(selectedEnv === 'all'
                                    ? {}
                                    : { environment: selectedEnv }),
                            }}
                        >
                            <ArrowUpRight className="mr-2 size-4" />
                            Deployments
                        </AuthDashboardDeployments.Link>
                    </DropdownMenuItem>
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
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        disabled={!canToggleActive || toggleActive.isPending}
                        onSelect={() => {
                            if (!canToggleActive) return
                            if (isActive) setSwitchOffOpen(true)
                            else void switchOn()
                        }}
                    >
                        <Power className="mr-2 size-4" />
                        {isActive ? 'Switch off…' : 'Switch on'}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>

            {canDeploy && blockedReason !== null ? (
                <p className="text-muted-foreground basis-full text-xs">
                    {blockedReason}
                </p>
            ) : null}

            {startedRun !== null ? (
                <div
                    aria-live="polite"
                    className="border-border/60 flex flex-wrap items-center gap-2 rounded-md border px-2 py-1 text-xs"
                >
                    <span className="text-muted-foreground">
                        Run in {startedRun.environmentName}
                    </span>
                    <IdChip id={startedRun.deploymentId} label="Copy run id" />
                    <Badge variant="outline">
                        {cancelRequested
                            ? 'cancellation requested'
                            : startedRun.status}
                    </Badge>
                    <AuthDashboardDeployments.Link
                        search={{
                            project: projectId,
                            service: serviceId,
                            deploymentId: startedRun.deploymentId,
                            environment: startedRun.environmentName,
                        }}
                        className="text-primary font-medium hover:underline"
                    >
                        View
                    </AuthDashboardDeployments.Link>
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2"
                        disabled={
                            !canCancel || cancel.isPending || cancelRequested
                        }
                        onClick={() => void cancelStartedRun()}
                    >
                        {cancelRequested ? 'Cancel requested' : 'Cancel'}
                    </Button>
                </div>
            ) : null}

            <Dialog open={deployOpen} onOpenChange={setDeployOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            Deploy “{serviceName}” to{' '}
                            {targetLabel ?? 'no environment'}?
                        </DialogTitle>
                        <DialogDescription>
                            This starts one new run from the saved
                            configuration. Nothing is cancelled and nothing
                            already running is replaced.
                        </DialogDescription>
                    </DialogHeader>

                    <dl className="grid gap-2 text-sm">
                        <div className="flex items-start justify-between gap-3">
                            <dt className="text-muted-foreground">Target</dt>
                            <dd className="text-right font-medium">
                                {targetLabel ?? 'No environment selected'}
                            </dd>
                        </div>
                        <div className="flex items-start justify-between gap-3">
                            <dt className="text-muted-foreground">Source</dt>
                            <dd className="text-right">
                                <span className="text-muted-foreground text-xs">
                                    {SOURCE_KIND_WORD[sourceDescription.kind]}{' '}
                                    ·{' '}
                                </span>
                                {sourceDescription.label}
                            </dd>
                        </div>
                        <div className="flex items-start justify-between gap-3">
                            <dt className="text-muted-foreground">
                                Previous success
                            </dt>
                            <dd className="flex flex-wrap items-center justify-end gap-2 text-right">
                                {previousSuccess === null ? (
                                    <span className="text-muted-foreground">
                                        None in {targetLabel ?? 'this scope'}{' '}
                                        yet — this would be the first.
                                    </span>
                                ) : (
                                    <>
                                        <IdChip
                                            id={previousSuccess.id}
                                            label="Copy previous run id"
                                        />
                                        <Time iso={previousSuccess.createdAt} />
                                        {previousCommit ? (
                                            <span className="text-muted-foreground text-xs">
                                                {previousCommit}
                                            </span>
                                        ) : null}
                                    </>
                                )}
                            </dd>
                        </div>
                    </dl>

                    {dirtyWarning !== null ? (
                        <p
                            role="status"
                            className="border-status-pending/40 bg-status-pending/10 text-status-pending rounded-md border px-3 py-2 text-xs"
                        >
                            {dirtyWarning}{' '}
                            {targetLabel !== null ? (
                                <AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral.Link
                                    projectId={projectId}
                                    serviceId={serviceId}
                                    className="font-medium underline underline-offset-2"
                                >
                                    Open configuration
                                </AuthDashboardProjectsProjectIdServicesServiceIdConfigurationGeneral.Link>
                            ) : null}
                        </p>
                    ) : null}

                    <DialogFooter>
                        <Button
                            variant="outline"
                            autoFocus
                            onClick={() => {
                                setDeployOpen(false)
                            }}
                        >
                            Cancel
                        </Button>
                        <Button
                            disabled={trigger.isPending || target.name === null}
                            onClick={() => void deploy()}
                        >
                            {trigger.isPending ? (
                                <Loader2 className="mr-1.5 size-4 animate-spin" />
                            ) : null}
                            {confirmLabel}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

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
                                    <Time iso={restore.current.createdAt} />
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

            <DecisionDialog
                level="consequence"
                open={switchOffOpen}
                onOpenChange={setSwitchOffOpen}
                title={`Switch off “${serviceName}”?`}
                objectName={serviceName}
                confirmLabel={`Switch off ${serviceName}`}
                cancelLabel="Keep it on"
                pending={toggleActive.isPending}
                consequence={
                    replicaCount > 0
                        ? `Stops ${String(replicaCount)} running ${replicaCount === 1 ? 'replica' : 'replicas'} and stops the service from taking new deployments. Deployments, configuration and environment variables are kept.`
                        : 'No replica is running. The service stops accepting deployments; its configuration and history are kept.'
                }
                onConfirm={async () => {
                    await setActive(false)
                    setSwitchOffOpen(false)
                }}
            />
        </div>
    )
}
