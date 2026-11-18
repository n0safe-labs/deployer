'use client'

import {
    Copy,
    ExternalLink,
    Rocket,
    RotateCw,
    XCircle,
} from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'

import type { Deployment } from '@deployer/contracts-entities'

import { EnvironmentBadge } from '@/components/dashboard/env-badge'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import type { DataTableColumn } from '@/components/data-table/DataTableShell'
import { formatDuration } from '@/lib/format/time'
import {
    AuthDashboardDeployments,
    AuthDashboardProjectsProjectIdServicesServiceId,
} from '@/routes'

import { IdChip } from '../../projects/_components/workload/CopyButton'
import {
    deploymentDurationMs,
    deploymentStartedAt,
    isInProgress,
} from '../../projects/_utils/workload'
import { commitUrl, deployAgainSource } from '../_utils/deployment-run'

export interface ServiceRef {
    name: string
    projectId: string
}

/** The run's own address (wave-3 §4.5) — never `?deploymentId=`. */
export function deploymentRunHref(deploymentId: string): string {
    return `${AuthDashboardDeployments()}/${encodeURIComponent(deploymentId)}`
}

function RunCell({
    run,
    service,
}: {
    run: Deployment
    service: ServiceRef | undefined
}) {
    const failed = run.status === 'failed'
    return (
        <div
            className={
                failed
                    ? 'border-status-danger flex min-w-0 flex-col gap-0.5 border-l-2 pl-2'
                    : 'flex min-w-0 flex-col gap-0.5'
            }
        >
            {service === undefined ? (
                // The name join is a lookup, never a scope: an unknown name
                // still renders the row and its run, addressed by id.
                <span className="text-muted-foreground font-mono text-xs">
                    {run.serviceId.slice(0, 8)}
                </span>
            ) : (
                <AuthDashboardProjectsProjectIdServicesServiceId.Link
                    projectId={service.projectId}
                    serviceId={run.serviceId}
                    className="truncate text-sm font-medium hover:underline"
                >
                    {service.name}
                </AuthDashboardProjectsProjectIdServicesServiceId.Link>
            )}
            {run.domainUrl === null ? null : (
                <a
                    href={run.domainUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary flex max-w-56 items-center gap-1 truncate font-mono text-xs font-normal hover:underline"
                >
                    <span className="truncate">
                        {run.domainUrl.replace(/^https?:\/\//, '')}
                    </span>
                    <ExternalLink className="size-3 shrink-0" aria-hidden />
                    <span className="sr-only">
                        {run.domainUrl} (opens in a new tab)
                    </span>
                </a>
            )}
            <IdChip id={run.id} label="Copy run id" />
        </div>
    )
}

function SourceCell({ run }: { run: Deployment }) {
    const branch = run.sourceConfig?.branch ?? null
    const sha = run.sourceConfig?.commitSha ?? null
    const link = commitUrl(run.sourceConfig)
    const primary = branch ?? run.containerImage ?? run.sourceType
    return (
        <div className="flex min-w-0 flex-col gap-0.5">
            <code className="truncate font-mono text-xs" title={primary}>
                {primary}
            </code>
            {sha === null ? null : link === null ? (
                <span className="text-muted-foreground font-mono text-xs">
                    {sha.slice(0, 8)}
                </span>
            ) : (
                <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary inline-flex items-center gap-1 font-mono text-xs hover:underline"
                >
                    {sha.slice(0, 8)}
                    <ExternalLink className="size-3" aria-hidden />
                    <span className="sr-only">
                        commit {sha} on {run.sourceConfig?.repositoryUrl} (opens
                        in a new tab)
                    </span>
                </a>
            )}
        </div>
    )
}

export function DeploymentRowActions({
    run,
    actionPending,
    onCancel,
    onRetry,
    onDeploySource,
}: {
    run: Deployment
    actionPending: boolean
    onCancel: (run: Deployment) => void
    onRetry: (id: string) => void
    onDeploySource: (run: Deployment) => void
}) {
    const source = deployAgainSource(run)
    // Only the verbs the run's state can carry: no disabled row without a
    // reason, because every state below names what it would do.
    const canCancel = isInProgress(run.status)
    const canRetry = run.status === 'failed'
    const hasMenu = canCancel || canRetry || source.ok

    return (
        <div className="flex items-center justify-end gap-1">
            <Button asChild variant="ghost" size="sm">
                <Link href={deploymentRunHref(run.id)}>Open</Link>
            </Button>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label={`Actions for run ${run.id.slice(0, 8)}`}
                    >
                        <span aria-hidden>⋯</span>
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem asChild>
                        <Link href={deploymentRunHref(run.id)}>Open run</Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        onSelect={() => {
                            void navigator.clipboard
                                .writeText(
                                    new URL(
                                        deploymentRunHref(run.id),
                                        window.location.origin
                                    ).toString()
                                )
                                .then(() => {
                                    toast('Run link copied')
                                })
                        }}
                    >
                        <Copy className="mr-2 size-3.5" aria-hidden />
                        Copy run link
                    </DropdownMenuItem>
                    {hasMenu ? <DropdownMenuSeparator /> : null}
                    {actionPending ? (
                        <DropdownMenuLabel className="text-muted-foreground">
                            Another action is still running
                        </DropdownMenuLabel>
                    ) : null}
                    {canCancel ? (
                        <DropdownMenuItem
                            disabled={actionPending}
                            onSelect={() => {
                                onCancel(run)
                            }}
                        >
                            <XCircle
                                className="mr-2 size-3.5"
                                aria-hidden
                            />
                            Cancel run…
                        </DropdownMenuItem>
                    ) : null}
                    {canRetry ? (
                        <DropdownMenuItem
                            disabled={actionPending}
                            onSelect={() => {
                                onRetry(run.id)
                            }}
                        >
                            <RotateCw
                                className="mr-2 size-3.5"
                                aria-hidden
                            />
                            Retry
                        </DropdownMenuItem>
                    ) : null}
                    {source.ok ? (
                        <DropdownMenuItem
                            disabled={actionPending}
                            onSelect={() => {
                                onDeploySource(run)
                            }}
                        >
                            <Rocket
                                className="mr-2 size-3.5"
                                aria-hidden
                            />
                            Deploy this source…
                        </DropdownMenuItem>
                    ) : null}
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
    )
}

export interface DeploymentColumnOptions {
    services: ReadonlyMap<string, ServiceRef>
    now: number
}

/**
 * The ledger's seven columns, in reading priority order: the run, its verdict,
 * its lane, then the facts. Sortable heads exist only for the fields the server
 * sorts; anything else would sort the page and claim to sort the ledger.
 */
export function deploymentColumns({
    services,
    now,
}: DeploymentColumnOptions): DataTableColumn<Deployment>[] {
    return [
        {
            id: 'run',
            header: 'Run',
            priority: 1,
            cell: (run) => (
                <RunCell run={run} service={services.get(run.serviceId)} />
            ),
        },
        {
            id: 'status',
            header: 'Status',
            priority: 2,
            sortKey: 'status',
            cell: (run) => (
                <Status model="deployment" value={run.status} size="sm" />
            ),
        },
        {
            id: 'environment',
            header: 'Environment',
            priority: 3,
            cell: (run) => <EnvironmentBadge environment={run.environment} />,
        },
        {
            id: 'started',
            header: 'Started',
            priority: 4,
            sortKey: 'createdAt',
            nowrap: true,
            cell: (run) => (
                <Time
                    iso={deploymentStartedAt(run)}
                    className="text-muted-foreground text-sm"
                />
            ),
        },
        {
            id: 'duration',
            header: 'Duration',
            priority: 5,
            align: 'end',
            nowrap: true,
            cell: (run) => (
                <span className="text-sm tabular-nums">
                    {formatDuration(deploymentDurationMs(run, run.status, now))}
                </span>
            ),
        },
        {
            id: 'source',
            header: 'Source',
            priority: 6,
            cell: (run) => <SourceCell run={run} />,
        },
        {
            id: 'actor',
            header: 'Actor',
            priority: 7,
            cell: (run) =>
                run.triggeredBy === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span className="text-sm">{run.triggeredBy}</span>
                ),
        },
    ]
}
