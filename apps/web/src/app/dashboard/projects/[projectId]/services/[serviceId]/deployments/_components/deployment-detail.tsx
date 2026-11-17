'use client'

import { RotateCcw } from 'lucide-react'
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
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import {
    EnvironmentBadge,
    StatStrip,
    StatStripItem,
    StatusBadge,
} from '@/components/dashboard'
import {
    useCancelDeployment,
    useDeploymentLogs,
    useRetryDeployment,
    useRollbackDeployment,
} from '@/domains/deployment/hooks'
import { formatDateTime } from '@/lib/format/date'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'
import { AuthDashboardProjectsProjectIdServicesServiceIdLogs } from '@/routes'

import { IdChip } from '../../../../../_components/workload/CopyButton'
import { RelativeTime } from '../../../../../_components/workload/RelativeTime'
import { ServiceUrl } from '../../../../../_components/workload/ServiceUrl'
import {
    cancelDialogCopy,
    restartToastCopy,
    rollbackToastCopy,
} from '../../../../../_utils/deploy-action-copy'
import { deploymentProgressCopy } from '../../../../../_utils/deployment-failure'
import {
    resolveRollbackTarget,
    type RollbackCandidate,
} from '../../../../../_utils/rollback'
import {
    serviceUrl,
    type ServiceUrlState,
} from '../../../../../_utils/service-url'
import { selectStuckAfterSuccess } from '../../../../../_utils/stuck-after-success'
import {
    deploymentDurationMs,
    deploymentStartedAt,
    formatDuration,
} from '../../../../../_utils/workload'
import { isRunningDeployment } from '../../_utils/service-header'

import { DeploymentFailureCard } from './deployment-failure-card'
import { DeploymentLogsViewer } from './deployment-logs-viewer'
import { DeploymentStuckPanel } from './deployment-stuck-panel'

export interface DetailDeployment {
    id: string
    status: string
    environment: string
    sourceType: string
    containerImage: string | null
    domainUrl: string | null
    healthCheckUrl: string | null
    errorMessage: string | null
    triggeredBy: string | null
    createdAt: string | Date
    buildStartedAt: string | Date | null
    buildCompletedAt: string | Date | null
    deployStartedAt: string | Date | null
    deployCompletedAt: string | Date | null
}

export interface DetailReplica {
    id: string
    name: string
    status: string
    health: string
    cpuPercent: number | null
    memoryPercent: number | null
    restartCount: number
}

function percent(value: number | null): string {
    return value === null || Number.isNaN(value) ? '—' : `${value.toFixed(1)}%`
}

export function DeploymentDetail({
    deployment,
    replicas,
    projectId,
    serviceId,
    serviceName,
    now,
    previousLiveNote,
    laneUrl,
    replicasUnknown,
    routeDataMissing,
    allDeployments,
}: {
    deployment: DetailDeployment
    replicas: readonly DetailReplica[]
    projectId: string
    serviceId: string
    /** Human name of the service, so confirmations do not name a UUID. */
    serviceName?: string
    now: number
    /** The "previous successful run stays live" sentence, when it is true. */
    previousLiveNote?: string | null
    /** The service's lane-derived URL, used when this run recorded none. */
    laneUrl?: ServiceUrlState
    /** True while the container list is loading or failed: absence proves nothing. */
    replicasUnknown?: boolean
    /** True while the service/project/ingress reads are loading or failed. */
    routeDataMissing?: boolean
    /** Every run of this service, so cancel/rollback can name their target. */
    allDeployments?: readonly RollbackCandidate[]
}) {
    const healthy = replicas.filter((r) => r.health === 'healthy').length
    const urlState: ServiceUrlState = deployment.domainUrl
        ? serviceUrl({ domainUrl: deployment.domainUrl })
        : (laneUrl ?? serviceUrl({}))

    // Same query key as the viewer below, so both read one fetch.
    const logsQuery = useDeploymentLogs(deployment.id, {
        limit: 500,
        offset: 0,
    })
    const logs = logsQuery.isSuccess ? logsQuery.data.logs : null
    const progress = deploymentProgressCopy({
        status: deployment.status,
        logs: logs ?? [],
    })
    const retry = useRetryDeployment()
    const cancel = useCancelDeployment()
    const rollback = useRollbackDeployment()
    const [cancelOpen, setCancelOpen] = React.useState(false)
    const [rollbackOpen, setRollbackOpen] = React.useState(false)
    const restore = resolveRollbackTarget(
        allDeployments ?? [],
        deployment.id
    )
    const canCancel = isRunningDeployment(deployment)

    const stuck = selectStuckAfterSuccess({
        status: deployment.status,
        domainUrl: deployment.domainUrl,
        laneUrl: urlState.url,
        healthCheckUrl: deployment.healthCheckUrl,
        replicas,
        replicasUnknown,
        routeDataMissing,
    })

    const handleRetry = () => {
        retry.mutate(
            { params: { id: deployment.id } },
            {
                onSuccess: (data) => {
                    const copy = restartToastCopy({
                        id: data.retryDeploymentId,
                    })
                    toast.success(copy.title, {
                        description: copy.description,
                    })
                },
                onError: (err) => {
                    toast.error('Could not retry this deployment', {
                        description: isDefinedORPCError(err)
                            ? getErrorMessage(err)
                            : UNKNOWN_ORPC_ERROR_MESSAGE,
                    })
                },
            }
        )
    }

    const handleCancel = () => {
        const copy = cancelDialogCopy({
            id: deployment.id,
            status: deployment.status,
        })
        cancel.mutate(
            { params: { id: deployment.id } },
            {
                onSuccess: () => {
                    toast.success('Deployment cancelled', {
                        description: `${deployment.environment}: ${copy.description}`,
                    })
                    setCancelOpen(false)
                },
                onError: (err) => {
                    toast.error('Could not cancel this deployment', {
                        description: isDefinedORPCError(err)
                            ? getErrorMessage(err)
                            : UNKNOWN_ORPC_ERROR_MESSAGE,
                    })
                },
            }
        )
    }

    const handleRollback = () => {
        if (restore === null) return
        const copy = rollbackToastCopy({ restoredId: restore.id })
        rollback.mutate(
            {
                params: { id: deployment.id },
                body: { targetDeploymentId: restore.id },
            },
            {
                onSuccess: () => {
                    toast.success(copy.title, {
                        description: copy.description,
                    })
                    setRollbackOpen(false)
                },
                onError: (err) => {
                    toast.error('Could not roll back', {
                        description: isDefinedORPCError(err)
                            ? getErrorMessage(err)
                            : UNKNOWN_ORPC_ERROR_MESSAGE,
                    })
                },
            }
        )
    }

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={deployment.status} />
                <EnvironmentBadge environment={deployment.environment} />
                <Badge variant="outline">{deployment.sourceType}</Badge>
                <IdChip id={deployment.id} label="Copy deployment id" />
                <div className="ml-auto flex flex-wrap items-center gap-2">
                    {deployment.status === 'failed' ? (
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={retry.isPending}
                            onClick={handleRetry}
                        >
                            <RotateCcw className="mr-1.5 size-3.5" />
                            Retry
                        </Button>
                    ) : null}
                    {canCancel ? (
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                                setCancelOpen(true)
                            }}
                        >
                            Cancel
                        </Button>
                    ) : null}
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={restore === null}
                        title={
                            restore === null
                                ? 'No earlier successful run in this environment to restore'
                                : `Restore ${restore.id.slice(0, 8)} in ${restore.environment ?? 'an undeclared environment'}`
                        }
                        onClick={() => {
                            setRollbackOpen(true)
                        }}
                    >
                        Roll back
                    </Button>
                    <Button asChild size="sm" variant="outline">
                        <AuthDashboardProjectsProjectIdServicesServiceIdLogs.Link
                            projectId={projectId}
                            serviceId={serviceId}
                        >
                            Service activity
                        </AuthDashboardProjectsProjectIdServicesServiceIdLogs.Link>
                    </Button>
                </div>
            </div>

            <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Cancel this deployment?</DialogTitle>
                        <DialogDescription>
                            {serviceName ?? serviceId.slice(0, 8)} in{' '}
                            {deployment.environment}:{' '}
                            {
                                cancelDialogCopy({
                                    id: deployment.id,
                                    status: deployment.status,
                                }).description
                            }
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
                            disabled={cancel.isPending}
                            onClick={handleCancel}
                        >
                            Cancel deployment
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={rollbackOpen} onOpenChange={setRollbackOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Roll back?</DialogTitle>
                        <DialogDescription>
                            {restore === null
                                ? 'There is no earlier successful run of this service in this environment to restore.'
                                : `This replaces run ${deployment.id.slice(0, 8)} in ${restore.environment ?? deployment.environment} with run ${restore.id.slice(0, 8)}, last started ${formatDateTime(restore.createdAt)}. Redeploying is the way back.`}
                        </DialogDescription>
                    </DialogHeader>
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
                            onClick={handleRollback}
                        >
                            Roll back
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <DeploymentFailureCard
                status={deployment.status}
                errorMessage={deployment.errorMessage}
                logs={logs}
                logsHref="#deployment-logs"
                logsFailed={logsQuery.isError}
                note={previousLiveNote}
                onRetry={handleRetry}
                retrying={retry.isPending}
            />

            <DeploymentStuckPanel
                state={stuck}
                projectId={projectId}
                environment={deployment.environment}
            />

            {progress ? (
                <p role="status" className="text-muted-foreground text-sm">
                    {progress}
                </p>
            ) : null}

            {deployment.errorMessage && deployment.status !== 'failed' ? (
                <p
                    role="alert"
                    className="border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-sm"
                >
                    {deployment.errorMessage}
                </p>
            ) : null}

            <StatStrip bare>
                <StatStripItem
                    label="Started"
                    value={
                        <RelativeTime value={deploymentStartedAt(deployment)} />
                    }
                    hint={formatDateTime(deploymentStartedAt(deployment))}
                />
                <StatStripItem
                    label="Duration"
                    value={formatDuration(
                        deploymentDurationMs(deployment, deployment.status, now)
                    )}
                />
                <StatStripItem
                    label="Initiated by"
                    value={deployment.triggeredBy ?? undefined}
                />
                <StatStripItem
                    label="Containers"
                    value={
                        replicas.length === 0
                            ? undefined
                            : `${String(healthy)}/${String(replicas.length)} healthy`
                    }
                    hint={
                        replicas.length === 0
                            ? 'none running in this environment'
                            : undefined
                    }
                    tone={
                        replicas.length === 0
                            ? undefined
                            : healthy === replicas.length
                              ? 'live'
                              : 'pending'
                    }
                />
            </StatStrip>

            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                <dt className="text-muted-foreground">Image</dt>
                <dd className="font-mono text-xs break-all">
                    {deployment.containerImage ?? '—'}
                </dd>
                <dt className="text-muted-foreground">URL</dt>
                <dd>
                    <ServiceUrl state={urlState} />
                </dd>
                {deployment.healthCheckUrl ? (
                    <>
                        <dt className="text-muted-foreground">Health probe</dt>
                        <dd className="font-mono text-xs break-all">
                            {deployment.healthCheckUrl}
                        </dd>
                    </>
                ) : null}
            </dl>

            <section aria-label="Containers" className="space-y-2">
                <h3 className="text-sm font-semibold">
                    Containers in {deployment.environment}
                </h3>
                {replicas.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No container of this service is running in this
                        environment.
                    </p>
                ) : (
                    <div className="overflow-x-auto rounded-lg border">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>Container</TableHead>
                                    <TableHead>State</TableHead>
                                    <TableHead>Health</TableHead>
                                    <TableHead className="text-right">
                                        CPU
                                    </TableHead>
                                    <TableHead className="text-right">
                                        Memory
                                    </TableHead>
                                    <TableHead className="text-right">
                                        Restarts
                                    </TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {replicas.map((r) => (
                                    <TableRow key={r.id}>
                                        <TableCell className="font-mono text-xs">
                                            {r.name}
                                        </TableCell>
                                        <TableCell>
                                            <StatusBadge status={r.status} />
                                        </TableCell>
                                        <TableCell>
                                            <StatusBadge status={r.health} />
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {percent(r.cpuPercent)}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {percent(r.memoryPercent)}
                                        </TableCell>
                                        <TableCell className="text-right tabular-nums">
                                            {r.restartCount}
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                )}
            </section>

            <section
                aria-label="Logs"
                id="deployment-logs"
                className="scroll-mt-20 space-y-2"
            >
                <h3 className="text-sm font-semibold">
                    Build and deploy output
                </h3>
                <DeploymentLogsViewer
                    deploymentId={deployment.id}
                    status={deployment.status}
                />
            </section>
        </div>
    )
}
