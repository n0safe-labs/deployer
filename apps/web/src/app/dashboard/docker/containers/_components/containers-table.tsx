'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import { EnvironmentBadge } from '@/components/dashboard'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
    type DataTableSelection,
    type DataTableSort,
} from '@/components/data-table/DataTableShell'
import { formatPercent } from '@/lib/format'
import { AuthDashboardDockerContainersContainerId } from '@/routes'

import { isContainerSortKey } from '../_models/container-list.model'

import { ContainerRowActions } from './container-row-actions'
import { ContainerStatusCell } from './container-status-cell'

import type {
    ContainerAction,
    ContainerRow,
    ContainerSortKey,
} from '../_models/container-list.model'
import type { ReactNode } from 'react'

const UNKNOWN_RESOURCES =
    'No CPU or memory reading for this container: the engine reported none, or it is not running.'
const RESOURCES_SOURCE =
    'CPU share · memory share, from the engine metrics stream. Tinted above 80%.'

function ResourcesCell({ row }: { row: ContainerRow }) {
    if (row.cpuPercent === null && row.memoryPercent === null)
        return (
            <span className="text-muted-foreground" title={UNKNOWN_RESOURCES}>
                —
            </span>
        )
    const hot = (row.cpuPercent ?? 0) >= 80 || (row.memoryPercent ?? 0) >= 80
    return (
        <span
            className={hot ? 'text-destructive tabular-nums' : 'tabular-nums'}
            title={RESOURCES_SOURCE}
        >
            {formatPercent(row.cpuPercent, { scale: 'percent' })} ·{' '}
            {formatPercent(row.memoryPercent, { scale: 'percent' })}
        </span>
    )
}

/**
 * The containers table: five data columns and one action cell, delegated to
 * `DataTableShell` (caption, `aria-sort`, sticky head, selection, pager, card
 * projection below `md`). Sorted by attention through the URL — an unhealthy
 * row leads a more recently updated healthy one.
 */
export function ContainersTable({
    rows,
    selectedIds,
    sort,
    isLoading,
    isFetching,
    error,
    onRetry,
    empty,
    filtered,
    page,
    pageSize,
    total,
    actionsDisabled,
    onSelectionChange,
    onSortChange,
    onPageChange,
    onAction,
}: {
    rows: readonly ContainerRow[]
    selectedIds: ReadonlySet<string>
    sort: DataTableSort
    isLoading: boolean
    isFetching: boolean
    error?: unknown
    onRetry: () => void
    empty: ReactNode
    filtered: { active: boolean; onClear: () => void }
    page: number
    pageSize: number
    total: number
    actionsDisabled: boolean
    onSelectionChange: (next: ReadonlySet<string>) => void
    onSortChange: (key: ContainerSortKey, direction: 'asc' | 'desc') => void
    onPageChange: (page: number) => void
    onAction: (action: ContainerAction, rows: ContainerRow[]) => void
}) {
    const columns: readonly DataTableColumn<ContainerRow>[] = [
        {
            id: 'container',
            header: 'Container',
            priority: 1,
            sortKey: 'attention',
            cell: (row) => (
                <div className="space-y-0.5">
                    <AuthDashboardDockerContainersContainerId.Link
                        containerId={row.id}
                        search={{ tab: 'overview' }}
                        className="font-medium hover:underline"
                    >
                        {row.name}
                    </AuthDashboardDockerContainersContainerId.Link>
                    <div className="flex flex-wrap items-center gap-1.5">
                        {row.restartCount > 0 ? (
                            <Badge
                                variant="outline"
                                className="tabular-nums"
                                title={`Restarted ${String(row.restartCount)} times`}
                            >
                                ×{row.restartCount}
                            </Badge>
                        ) : null}
                        {row.environment ? (
                            <EnvironmentBadge environment={row.environment} />
                        ) : null}
                        <Badge variant="outline">
                            {row.managedBy === 'deployment_service'
                                ? 'Managed'
                                : 'Unmanaged'}
                        </Badge>
                    </div>
                </div>
            ),
        },
        {
            id: 'image',
            header: 'Image',
            priority: 2,
            cell: (row) => (
                <div className="space-y-0.5">
                    <p className="font-mono text-xs break-all">{row.image}</p>
                    {row.ports.length > 0 ? (
                        <ul className="text-muted-foreground font-mono text-xs">
                            {row.ports.map((port) => (
                                <li key={port}>{port}</li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-muted-foreground text-xs">
                            No published ports
                        </p>
                    )}
                </div>
            ),
        },
        {
            id: 'state',
            header: 'State',
            priority: 3,
            sortKey: 'state',
            cell: (row) => <ContainerStatusCell row={row} />,
        },
        {
            id: 'resources',
            header: 'Resources',
            priority: 4,
            align: 'end',
            sortKey: 'resources',
            cell: (row) => <ResourcesCell row={row} />,
        },
        {
            id: 'age',
            header: 'Age',
            priority: 5,
            align: 'end',
            sortKey: 'age',
            cell: (row) => <Time iso={row.updatedAt} />,
        },
    ]

    const selection: DataTableSelection<ContainerRow> = {
        selected: selectedIds,
        onChange: onSelectionChange,
        rowLabel: (row) => row.name,
    }

    return (
        <DataTableShell
            label="Containers on this node"
            caption={`Containers on this node, ${String(total)} matching`}
            rows={rows}
            columns={columns}
            rowKey={(row) => row.id}
            rowHref={(row) =>
                AuthDashboardDockerContainersContainerId({
                    containerId: row.id,
                })
            }
            sort={sort}
            onSortChange={(next) => {
                if (isContainerSortKey(next.key))
                    onSortChange(next.key, next.dir)
            }}
            selection={selection}
            pager={{
                page,
                pageSize,
                total,
                onPageChange,
            }}
            mobileFamily="A"
            isLoading={isLoading}
            isFetching={isFetching}
            error={error}
            onRetry={onRetry}
            empty={empty}
            filtered={filtered}
            rowActions={(row) => (
                <ContainerRowActions
                    row={row}
                    onAction={onAction}
                    disabled={actionsDisabled}
                />
            )}
            stickyHeader
        />
    )
}
