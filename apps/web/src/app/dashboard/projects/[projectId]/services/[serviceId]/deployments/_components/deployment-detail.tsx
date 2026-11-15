'use client'

import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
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
    useDeploymentLogs,
    useRetryDeployment,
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
import { deploymentProgressCopy } from '../../../../../_utils/deployment-failure'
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
    now,
    previousLiveNote,
    laneUrl,
    replicasUnknown,
    routeDataMissing,
}: {
    deployment: DetailDeployment
    replicas: readonly DetailReplica[]
    projectId: string
    serviceId: string
    now: number
    /** The "previous successful run stays live" sentence, when it is true. */
    previousLiveNote?: string | null
    /** The service's lane-derived URL, used when this run recorded none. */
    laneUrl?: ServiceUrlState
    /** True while the container list is loading or failed: absence proves nothing. */
    replicasUnknown?: boolean
    /** True while the service/project/ingress reads are loading or failed. */
    routeDataMissing?: boolean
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

    const stuck = selectStuckAfterSuccess({
        status: deployment.status,
        domainUrl: deployment.domainUrl,
        laneUrl: urlState.url,
        healthCheckUrl: deployment.healthCheckUrl,
        replicas,
        replicasUnknown,
        routeDataMissing,
    })

    const handleRetry = async () => {
        try {
            await retry.mutateAsync({ params: { id: deployment.id } })
            toast.success('Retry queued', {
                description:
                    'A new run started from the same source. The failed run stays in the list.',
            })
        } catch (err) {
            toast.error('Could not retry this deployment', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err)
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={deployment.status} />
                <EnvironmentBadge environment={deployment.environment} />
                <Badge variant="outline">{deployment.sourceType}</Badge>
                <IdChip id={deployment.id} label="Copy deployment id" />
                <Button asChild size="sm" variant="outline" className="ml-auto">
                    <AuthDashboardProjectsProjectIdServicesServiceIdLogs.Link
                        projectId={projectId}
                        serviceId={serviceId}
                    >
                        Service activity
                    </AuthDashboardProjectsProjectIdServicesServiceIdLogs.Link>
                </Button>
            </div>

            <DeploymentFailureCard
                status={deployment.status}
                errorMessage={deployment.errorMessage}
                logs={logs}
                logsHref="#deployment-logs"
                logsFailed={logsQuery.isError}
                note={previousLiveNote}
                onRetry={() => void handleRetry()}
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
