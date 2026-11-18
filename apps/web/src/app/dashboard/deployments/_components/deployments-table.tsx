'use client'

import { RotateCw, ExternalLink, RotateCcw, Star, XCircle } from 'lucide-react'
import Link from 'next/link'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { StatusBadge, EnvironmentBadge } from '@/components/dashboard'
import { formatDateTime } from '@/lib/format/date'
import {
    AuthDashboardProjectsProjectIdServicesServiceId,
    AuthDashboardProjectsProjectIdServicesServiceIdDeployments,
} from '@/routes'

import { IdChip } from '../../projects/_components/workload/CopyButton'
import { RelativeTime } from '../../projects/_components/workload/RelativeTime'
import {
    deploymentDurationMs,
    deploymentStartedAt,
    formatDuration,
    isInProgress,
} from '../../projects/_utils/workload'
import type { DeploymentColumn } from '../_models/deployment-view-state'

export interface DeploymentTableRow {
    id: string
    serviceId: string
    status: string
    environment?: string | null
    triggeredBy?: string | null
    domainUrl?: string | null
    createdAt?: string | Date | null
    buildStartedAt?: string | Date | null
    buildCompletedAt?: string | Date | null
    deployStartedAt?: string | Date | null
    deployCompletedAt?: string | Date | null
}

export interface ServiceRef {
    name: string
    projectId: string
}

/** The service run detail, addressed by `?deploymentId=`, never by "newest". */
export function deploymentDetailsHref(input: {
    projectId: string
    serviceId: string
    deploymentId: string
}): string {
    const base = AuthDashboardProjectsProjectIdServicesServiceIdDeployments({
        projectId: input.projectId,
        serviceId: input.serviceId,
    })
    const separator = base.includes('?') ? '&' : '?'
    return `${base}${separator}deploymentId=${encodeURIComponent(input.deploymentId)}`
}

function StarButton({
    starred,
    onToggle,
}: {
    starred: boolean
    onToggle: () => void
}) {
    return (
        <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-pressed={starred}
            aria-label={
                starred ? 'Remove from starred' : 'Star this deployment'
            }
            onClick={onToggle}
        >
            <Star
                className={`size-3.5 ${starred ? 'fill-current text-amber-500' : 'text-muted-foreground'}`}
            />
        </Button>
    )
}

/**
 * One action set for both presentations (table row and narrow-screen card), so
 * the phone cannot offer a different set of operations from the desktop.
 */
function DeploymentActions({
    row,
    svc,
    actionPending,
    rollbackable,
    permissions,
    onRetry,
    onCancel,
    onRollback,
}: {
    row: DeploymentTableRow
    svc?: ServiceRef
    actionPending: boolean
    rollbackable: boolean
    permissions: { retry: boolean; cancel: boolean; rollback: boolean }
    onRetry: (id: string) => void
    onCancel: (id: string) => void
    onRollback: (id: string) => void
}) {
    return (
        <div className="flex flex-wrap items-center justify-end gap-1">
            {isInProgress(row.status) ? (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={actionPending || !permissions.cancel}
                    title={
                        permissions.cancel
                            ? undefined
                            : 'Requires the deployment:cancel permission'
                    }
                    onClick={() => {
                        onCancel(row.id)
                    }}
                >
                    <XCircle className="mr-1.5 size-3.5" />
                    Cancel
                </Button>
            ) : null}
            {row.status === 'failed' ? (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={actionPending || !permissions.retry}
                    title={
                        permissions.retry
                            ? undefined
                            : 'Requires the deployment:create permission'
                    }
                    onClick={() => {
                        onRetry(row.id)
                    }}
                >
                    <RotateCw className="mr-1.5 size-3.5" />
                    Retry
                </Button>
            ) : null}
            {row.status === 'success' && rollbackable ? (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={actionPending || !permissions.rollback}
                    title={
                        permissions.rollback
                            ? undefined
                            : 'Requires the deployment:rollback permission'
                    }
                    onClick={() => {
                        onRollback(row.id)
                    }}
                >
                    <RotateCcw className="mr-1.5 size-3.5" />
                    Roll back
                </Button>
            ) : null}
            {svc ? (
                <Button asChild variant="ghost" size="sm">
                    <Link
                        href={deploymentDetailsHref({
                            projectId: svc.projectId,
                            serviceId: row.serviceId,
                            deploymentId: row.id,
                        })}
                    >
                        Details
                    </Link>
                </Button>
            ) : null}
        </div>
    )
}

export function DeploymentsTable({
    rows,
    services,
    now,
    visibleColumns,
    favourites,
    onToggleFavourite,
    rollbackable,
    actionPending,
    permissions,
    onRetry,
    onCancel,
    onRollback,
}: {
    rows: readonly DeploymentTableRow[]
    services: ReadonlyMap<string, ServiceRef>
    now: number
    visibleColumns: readonly DeploymentColumn[]
    favourites: ReadonlySet<string>
    onToggleFavourite: (id: string) => void
    /** Ids whose previous successful run (same service + environment) exists. */
    rollbackable: ReadonlySet<string>
    actionPending: boolean
    permissions: { retry: boolean; cancel: boolean; rollback: boolean }
    onRetry: (id: string) => void
    onCancel: (id: string) => void
    onRollback: (id: string) => void
}) {
    const shows = (column: DeploymentColumn) => visibleColumns.includes(column)

    return (
        <>
            {/* Below `md` each run is a card: nine columns at 375px hide the
                status and the actions off-screen. Same actions as the table. */}
            <div className="space-y-2 md:hidden">
                {rows.map((d) => {
                    const svc = services.get(d.serviceId)
                    const durationMs = deploymentDurationMs(d, d.status, now)
                    return (
                        <div
                            key={d.id}
                            className="border-border/70 bg-card/40 space-y-2 rounded-lg border p-3"
                        >
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex min-w-0 items-start gap-1">
                                    <StarButton
                                        starred={favourites.has(d.id)}
                                        onToggle={() => {
                                            onToggleFavourite(d.id)
                                        }}
                                    />
                                    <div className="min-w-0 space-y-0.5">
                                        {svc ? (
                                            <AuthDashboardProjectsProjectIdServicesServiceId.Link
                                                projectId={svc.projectId}
                                                serviceId={d.serviceId}
                                                className="block truncate text-sm font-medium hover:underline"
                                            >
                                                {svc.name}
                                            </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                                        ) : (
                                            <span
                                                className="text-muted-foreground block truncate text-sm"
                                                title={d.serviceId}
                                            >
                                                Service unavailable
                                            </span>
                                        )}
                                        {d.domainUrl ? (
                                            <a
                                                href={d.domainUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="text-primary block max-w-full truncate font-mono text-xs hover:underline"
                                            >
                                                {d.domainUrl.replace(
                                                    /^https?:\/\//,
                                                    ''
                                                )}
                                                <span className="sr-only">
                                                    {' '}
                                                    (opens in a new tab)
                                                </span>
                                            </a>
                                        ) : null}
                                    </div>
                                </div>
                                {shows('status') ? (
                                    <StatusBadge status={d.status} />
                                ) : null}
                            </div>

                            <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                                {shows('environment') ? (
                                    <EnvironmentBadge
                                        environment={d.environment}
                                    />
                                ) : null}
                                {shows('started') ? (
                                    <span>
                                        Started{' '}
                                        <RelativeTime
                                            value={deploymentStartedAt(d)}
                                        />
                                    </span>
                                ) : null}
                                {shows('duration') ? (
                                    <span className="tabular-nums">
                                        {formatDuration(durationMs)}
                                    </span>
                                ) : null}
                                {shows('initiatedBy') && d.triggeredBy ? (
                                    <span className="min-w-0 truncate">
                                        by {d.triggeredBy}
                                    </span>
                                ) : null}
                            </div>

                            <div className="flex items-center justify-between gap-2">
                                {shows('deployment') ? (
                                    <IdChip
                                        id={d.id}
                                        label="Copy deployment id"
                                    />
                                ) : (
                                    <span />
                                )}
                                <DeploymentActions
                                    row={d}
                                    svc={svc}
                                    actionPending={actionPending}
                                    rollbackable={rollbackable.has(d.id)}
                                    permissions={permissions}
                                    onRetry={onRetry}
                                    onCancel={onCancel}
                                    onRollback={onRollback}
                                />
                            </div>
                        </div>
                    )
                })}
            </div>

            <div className="hidden overflow-x-auto rounded-lg border md:block">
                <Table aria-label="Deployments">
                    <TableHeader className="bg-card sticky top-0">
                        <TableRow>
                            <TableHead className="w-8">
                                <span className="sr-only">Starred</span>
                            </TableHead>
                            <TableHead hidden={!shows('service')}>
                                Service
                            </TableHead>
                            <TableHead hidden={!shows('status')}>
                                Status
                            </TableHead>
                            <TableHead hidden={!shows('environment')}>
                                Environment
                            </TableHead>
                            <TableHead hidden={!shows('started')}>
                                Started
                            </TableHead>
                            <TableHead
                                className="text-right"
                                hidden={!shows('duration')}
                            >
                                Duration
                            </TableHead>
                            <TableHead hidden={!shows('initiatedBy')}>
                                Initiated by
                            </TableHead>
                            <TableHead hidden={!shows('deployment')}>
                                Deployment
                            </TableHead>
                            <TableHead className="text-right">
                                Actions
                            </TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {rows.map((d) => {
                            const svc = services.get(d.serviceId)
                            const durationMs = deploymentDurationMs(
                                d,
                                d.status,
                                now
                            )
                            const starred = favourites.has(d.id)
                            return (
                                <TableRow
                                    key={d.id}
                                    className="hover:bg-muted/40"
                                >
                                    <TableCell className="w-8">
                                        <StarButton
                                            starred={starred}
                                            onToggle={() => {
                                                onToggleFavourite(d.id)
                                            }}
                                        />
                                    </TableCell>
                                    <TableCell
                                        className="font-medium"
                                        hidden={!shows('service')}
                                    >
                                        {svc ? (
                                            <AuthDashboardProjectsProjectIdServicesServiceId.Link
                                                projectId={svc.projectId}
                                                serviceId={d.serviceId}
                                                className="hover:underline"
                                            >
                                                {svc.name}
                                            </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                                        ) : (
                                            <span
                                                className="text-muted-foreground"
                                                title={d.serviceId}
                                            >
                                                Service unavailable
                                            </span>
                                        )}
                                        {d.domainUrl ? (
                                            <a
                                                href={d.domainUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="text-primary flex max-w-56 items-center gap-1 truncate font-mono text-xs font-normal hover:underline"
                                            >
                                                <span className="truncate">
                                                    {d.domainUrl.replace(
                                                        /^https?:\/\//,
                                                        ''
                                                    )}
                                                </span>
                                                <ExternalLink
                                                    className="size-3 shrink-0"
                                                    aria-hidden
                                                />
                                                <span className="sr-only">
                                                    (opens in a new tab)
                                                </span>
                                            </a>
                                        ) : null}
                                    </TableCell>
                                    <TableCell hidden={!shows('status')}>
                                        <StatusBadge status={d.status} />
                                    </TableCell>
                                    <TableCell hidden={!shows('environment')}>
                                        <EnvironmentBadge
                                            environment={d.environment}
                                        />
                                    </TableCell>
                                    <TableCell hidden={!shows('started')}>
                                        <RelativeTime
                                            value={deploymentStartedAt(d)}
                                            className="text-muted-foreground text-sm"
                                        />
                                        <span className="sr-only">
                                            {formatDateTime(
                                                deploymentStartedAt(d)
                                            )}
                                        </span>
                                    </TableCell>
                                    <TableCell
                                        className="text-right text-sm tabular-nums"
                                        hidden={!shows('duration')}
                                    >
                                        {formatDuration(durationMs)}
                                    </TableCell>
                                    <TableCell
                                        className="text-sm"
                                        hidden={!shows('initiatedBy')}
                                    >
                                        {d.triggeredBy ?? (
                                            <span className="text-muted-foreground">
                                                —
                                            </span>
                                        )}
                                    </TableCell>
                                    <TableCell hidden={!shows('deployment')}>
                                        <IdChip
                                            id={d.id}
                                            label="Copy deployment id"
                                        />
                                    </TableCell>
                                    <TableCell>
                                        <DeploymentActions
                                            row={d}
                                            svc={svc}
                                            actionPending={actionPending}
                                            rollbackable={rollbackable.has(
                                                d.id
                                            )}
                                            permissions={permissions}
                                            onRetry={onRetry}
                                            onCancel={onCancel}
                                            onRollback={onRollback}
                                        />
                                    </TableCell>
                                </TableRow>
                            )
                        })}
                    </TableBody>
                </Table>
            </div>
        </>
    )
}
