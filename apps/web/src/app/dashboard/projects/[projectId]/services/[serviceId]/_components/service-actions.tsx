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
import { formatDuration } from '@/lib/format/time'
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

    const confirmCancel = async () => {
        if (running === null) return
        await cancel.mutateAsync({ params: { id: running.id } })
        toast.success('Deployment cancelled', {
            description: cancelDialogCopy({
                id: running.id,
                status: running.status ?? 'pending',
            }).description,
        })
        setCancelOpen(false)
    }

    const confirmRollback = async () => {
        if (restore === null) return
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
                        <Loader2 aria-hidden className="mr-1.5 size-4 animate-spin" />
                    ) : (
                        <Play aria-hidden className="mr-1.5 size-4" />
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
                        Actions <ChevronDown aria-hidden className="ml-1.5 size-4" />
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
                        <Copy aria-hidden className="mr-2 size-4" />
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
                            <ArrowUpRight aria-hidden className="mr-2 size-4" />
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
                        <XCircle aria-hidden className="mr-2 size-4" />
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
                        <Square aria-hidden className="mr-2 size-4" />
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
                        <Power aria-hidden className="mr-2 size-4" />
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
                    <Badge variant="outline">{startedRun.status}</Badge>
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
                </div>
            ) : null}

            <DecisionDialog
                open={deployOpen}
                onOpenChange={setDeployOpen}
                level="consequence"
                title={`Deploy “${serviceName}” to ${targetLabel ?? 'no environment'}?`}
                objectName={targetLabel ?? 'no environment'}
                confirmLabel={confirmLabel}
                blockedReason={
                    target.name === null
                        ? 'Choose an environment for this service first.'
                        : null
                }
                pending={trigger.isPending}
                consequence={
                    <>
                        starts one new run from the saved configuration (
                        {SOURCE_KIND_WORD[sourceDescription.kind]} ·{' '}
                        {sourceDescription.label}). Previous success in this
                        scope:{' '}
                        {previousSuccess === null
                            ? 'none yet — this would be the first'
                            : `${previousSuccess.id.slice(0, 8)} from `}
                        {previousSuccess === null ? null : (
                            <Time iso={previousSuccess.createdAt} />
                        )}
                        {previousCommit === null
                            ? ''
                            : ` at commit ${previousCommit}`}
                        . Nothing is cancelled and nothing already running is
                        replaced.
                        {dirtyWarning === null ? null : (
                            <>
                                {' '}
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
                            </>
                        )}
                    </>
                }
                onConfirm={async () => {
                    await deploy()
                }}
            />

            <DecisionDialog
                open={cancelOpen}
                onOpenChange={setCancelOpen}
                level="consequence"
                title="Cancel this run?"
                objectName={running === null ? 'no running run' : running.id}
                confirmLabel="Cancel run"
                cancelLabel="Keep it running"
                blockedReason={
                    running === null ? 'There is no running run.' : null
                }
                pending={cancel.isPending}
                consequence={
                    running === null
                        ? 'There is no running run to cancel.'
                        : cancelDialogCopy({
                              id: running.id,
                              status: running.status ?? 'pending',
                          }).description
                }
                onConfirm={async () => {
                    await confirmCancel()
                }}
            />

            <DecisionDialog
                open={rollbackOpen}
                onOpenChange={setRollbackOpen}
                level="consequence"
                title="Roll back to the previous version?"
                objectName={
                    restore === null ? 'no earlier run' : restore.target.id
                }
                confirmLabel="Roll back"
                cancelLabel="Keep current"
                blockedReason={
                    restore === null
                        ? 'There is no earlier successful deployment to restore.'
                        : null
                }
                pending={rollback.isPending}
                consequence={
                    restore === null
                        ? 'There is no earlier successful deployment to restore.'
                        : `replaces run ${restore.current.id.slice(0, 8)} with ${restore.target.id.slice(0, 8)}, which is ${formatDuration(
                              Math.max(
                                  0,
                                  new Date(
                                      restore.current.createdAt ?? ''
                                  ).getTime() -
                                      new Date(
                                          restore.target.createdAt ?? ''
                                      ).getTime()
                              )
                          )} older (${formatDateTime(restore.target.createdAt)}). Redeploying is the way back.`
                }
                onConfirm={async () => {
                    await confirmRollback()
                }}
            />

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
