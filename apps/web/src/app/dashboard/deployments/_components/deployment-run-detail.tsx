'use client'

import {
    ExternalLink,
    History,
    RotateCcw,
    RotateCw,
    Rocket,
    X,
    XCircle,
} from 'lucide-react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import type { Deployment } from '@deployer/contracts-entities'
import type { ReactNode } from 'react'

import { EnvironmentBadge, StatusBadge } from '@/components/dashboard'
import { formatDateTime } from '@/lib/format/date'
import { AuthDashboardProjectsProjectIdServicesServiceId } from '@/routes'

import { DeploymentLogsViewer } from '../../projects/[projectId]/services/[serviceId]/logs/_components/deployment-logs-viewer'
import { IdChip } from '../../projects/_components/workload/CopyButton'
import {
    deploymentDurationMs,
    deploymentStartedAt,
    formatDuration,
    isInProgress,
} from '../../projects/_utils/workload'
import {
    commitUrl,
    compareRuns,
    deployAgainSource,
    deploymentTimeline,
    type ComparisonRow,
} from '../_utils/deployment-run'
import { DeploymentTimeline } from './deployment-timeline'
import type { ServiceRef } from './deployments-table'

function Meta({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="min-w-0">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="text-sm break-words">{children}</dd>
        </div>
    )
}

function SourceLine({ run }: { run: Deployment }) {
    const link = commitUrl(run.sourceConfig)
    const sha = run.sourceConfig?.commitSha ?? null
    const branch = run.sourceConfig?.branch ?? null
    const repositoryUrl = run.sourceConfig?.repositoryUrl ?? null

    return (
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-muted-foreground">{run.sourceType}</span>
            {branch === null ? null : <code className="font-mono">{branch}</code>}
            {sha === null ? null : link === null ? (
                <IdChip id={sha} chars={8} label="Copy commit SHA" />
            ) : (
                <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary inline-flex items-center gap-1 font-mono hover:underline"
                >
                    {sha.slice(0, 8)}
                    <ExternalLink className="size-3" aria-hidden />
                    <span className="sr-only">
                        commit {sha} on {repositoryUrl} (opens in a new tab)
                    </span>
                </a>
            )}
        </span>
    )
}

function ComparisonTable({
    rows,
    previousId,
}: {
    rows: readonly ComparisonRow[]
    previousId: string
}) {
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-sm">
                <caption className="text-muted-foreground mb-2 text-left text-xs">
                    Compared with the previous success, run{' '}
                    <code className="font-mono">{previousId.slice(0, 8)}</code>.
                </caption>
                <thead>
                    <tr className="text-muted-foreground text-left text-xs">
                        <th scope="col" className="py-1 pr-3 font-normal">
                            Field
                        </th>
                        <th scope="col" className="py-1 pr-3 font-normal">
                            This run
                        </th>
                        <th scope="col" className="py-1 font-normal">
                            Previous success
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => (
                        <tr key={row.label} className="border-t">
                            <th
                                scope="row"
                                className="text-muted-foreground py-1 pr-3 text-left font-normal"
                            >
                                {row.label}
                            </th>
                            <td className="py-1 pr-3 font-mono">
                                {row.current}
                                {row.changed ? (
                                    <span className="sr-only"> (changed)</span>
                                ) : null}
                            </td>
                            <td className="py-1 font-mono">{row.previous}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}

export type PreviousRunState = 'loading' | 'error' | 'ready'

/**
 * ONE run, keyed by `?deploymentId=`. It renders the run it was given and never
 * falls back to "the newest": a run outside the loaded window is fetched by id
 * and its absence is stated, not replaced.
 */
export function DeploymentRunDetail({
    run,
    service,
    previous,
    previousState,
    now,
    actionPending,
    onClose,
    onCancel,
    onRetry,
    onRollback,
    onDeployAgain,
}: {
    run: Deployment
    service: ServiceRef | null
    previous: Deployment | null
    previousState: PreviousRunState
    now: number
    actionPending: boolean
    onClose: () => void
    onCancel: (id: string) => void
    onRetry: (id: string) => void
    onRollback: (id: string) => void
    onDeployAgain: (run: Deployment) => void
}) {
    const timeline = deploymentTimeline(run)
    const source = deployAgainSource(run)
    const canCancel = isInProgress(run.status)
    const canRetry = run.status === 'failed'
    const canRollback = run.status === 'success' && previous !== null

    return (
        <Card>
            <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                        <CardTitle className="flex flex-wrap items-center gap-2">
                            <StatusBadge status={run.status} />
                            <EnvironmentBadge environment={run.environment} />
                            {service === null ? (
                                <span className="text-muted-foreground text-sm font-normal">
                                    Service unavailable
                                </span>
                            ) : (
                                <AuthDashboardProjectsProjectIdServicesServiceId.Link
                                    projectId={service.projectId}
                                    serviceId={run.serviceId}
                                    className="text-sm font-normal hover:underline"
                                >
                                    {service.name}
                                </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                            )}
                        </CardTitle>
                        <p className="text-muted-foreground text-sm">
                            Run {run.id.slice(0, 8)} · started{' '}
                            {formatDateTime(deploymentStartedAt(run))} ·{' '}
                            {formatDuration(
                                deploymentDurationMs(run, run.status, now)
                            )}
                            {isInProgress(run.status) ? ' and counting' : ''}
                        </p>
                    </div>
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={onClose}
                    >
                        <X className="mr-1.5 size-4" />
                        Close
                    </Button>
                </div>
            </CardHeader>
            <CardContent className="space-y-5">
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Meta label="Run id">
                        <IdChip id={run.id} label="Copy deployment id" />
                    </Meta>
                    <Meta label="Actor">
                        {run.triggeredBy ?? (
                            <span className="text-muted-foreground">—</span>
                        )}
                    </Meta>
                    <Meta label="Source">
                        <SourceLine run={run} />
                    </Meta>
                    <Meta label="Image">
                        {run.containerImage === null ? (
                            <span className="text-muted-foreground">
                                no image recorded
                            </span>
                        ) : (
                            <code className="font-mono text-xs">
                                {run.containerImage}
                            </code>
                        )}
                    </Meta>
                </dl>

                <div className="flex flex-wrap items-center gap-2">
                    {canCancel ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={actionPending}
                            onClick={() => {
                                onCancel(run.id)
                            }}
                        >
                            <XCircle className="mr-1.5 size-3.5" />
                            Cancel
                        </Button>
                    ) : null}
                    {canRetry ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={actionPending}
                            onClick={() => {
                                onRetry(run.id)
                            }}
                        >
                            <RotateCw className="mr-1.5 size-3.5" />
                            Retry
                        </Button>
                    ) : null}
                    {canRollback ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={actionPending}
                            onClick={() => {
                                onRollback(run.id)
                            }}
                        >
                            <RotateCcw className="mr-1.5 size-3.5" />
                            Roll back
                        </Button>
                    ) : null}
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={actionPending || !source.ok}
                        title={source.ok ? undefined : source.reason}
                        onClick={() => {
                            onDeployAgain(run)
                        }}
                    >
                        <Rocket className="mr-1.5 size-3.5" />
                        Deploy this source again
                    </Button>
                </div>
                {source.ok ? null : (
                    <p className="text-muted-foreground text-sm">
                        {source.reason}
                    </p>
                )}

                <section aria-labelledby="run-timeline">
                    <h3
                        id="run-timeline"
                        className="mb-2 flex items-center gap-2 text-sm font-semibold"
                    >
                        <History className="size-4" />
                        Timeline
                    </h3>
                    <DeploymentTimeline steps={timeline} status={run.status} />
                </section>

                <section aria-labelledby="run-compare">
                    <h3
                        id="run-compare"
                        className="mb-2 text-sm font-semibold"
                    >
                        Compare with previous success
                    </h3>
                    {previous !== null ? (
                        <ComparisonTable
                            rows={compareRuns(run, previous, now)}
                            previousId={previous.id}
                        />
                    ) : previousState === 'loading' ? (
                        <p className="text-muted-foreground text-sm">
                            Looking for the previous successful run of{' '}
                            {service?.name ?? 'this service'} in{' '}
                            {run.environment}…
                        </p>
                    ) : previousState === 'error' ? (
                        <p className="text-muted-foreground text-sm">
                            The previous successful run could not be loaded, so
                            there is nothing to compare this run with.
                        </p>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            No earlier successful run of{' '}
                            {service?.name ?? 'this service'} in{' '}
                            {run.environment} exists, so there is nothing to
                            compare against.
                        </p>
                    )}
                </section>

                <section aria-labelledby="run-logs">
                    <h3 id="run-logs" className="mb-2 text-sm font-semibold">
                        Output
                    </h3>
                    <DeploymentLogsViewer
                        deploymentId={run.id}
                        status={run.status}
                    />
                </section>
            </CardContent>
        </Card>
    )
}
