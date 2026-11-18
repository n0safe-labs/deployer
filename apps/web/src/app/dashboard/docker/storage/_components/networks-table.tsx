'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import type { DockerNetwork } from '@deployer/contracts-entities'

import { EmptyState } from '@/components/dashboard'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
    type DataTableSort,
} from '@/components/data-table/DataTableShell'
import { formatNumber } from '@/lib/format'

import type { NetworkSort } from '../_utils/networks'

/**
 * Networks split into the rows the engine created and the three Docker creates
 * on every node. The built-ins are a separate table under a `Built-in` heading:
 * they exist forever, so mixing them into the removable list made `unused` look
 * like a cleanup queue it could never clear.
 */
export function NetworksTable({
    rows,
    builtIn,
    sort,
    onSortChange,
    onOpen,
    isLoading,
    isFetching,
    error,
    onRetry,
    hasFilters,
    onClearFilters,
}: {
    rows: readonly DockerNetwork[]
    builtIn: readonly DockerNetwork[]
    sort: NetworkSort
    onSortChange: (next: DataTableSort) => void
    onOpen: (id: string) => void
    isLoading: boolean
    isFetching: boolean
    /** Unknown on purpose: the ORPC hook types it that way. */
    error: unknown
    onRetry: () => void
    hasFilters: boolean
    onClearFilters: () => void
}) {
    const columns: DataTableColumn<DockerNetwork>[] = [
        {
            id: 'network',
            header: 'Network',
            priority: 1,
            sortKey: 'name',
            cell: (network) => (
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        aria-label={`Open network ${network.name}`}
                        onClick={() => {
                            onOpen(network.id)
                        }}
                        className="text-left font-mono text-sm font-medium break-all underline-offset-4 hover:underline"
                    >
                        {network.name}
                    </button>
                    {network.internal ? (
                        <Badge variant="outline">internal</Badge>
                    ) : null}
                </div>
            ),
        },
        {
            id: 'driver',
            header: 'Driver',
            priority: 2,
            sortKey: 'driver',
            cell: (network) => (
                <span className="font-mono text-xs">{network.driver}</span>
            ),
        },
        {
            id: 'subnet',
            header: 'Subnet',
            priority: 3,
            sortKey: 'subnet',
            cell: (network) =>
                network.subnet === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span className="font-mono text-xs">{network.subnet}</span>
                ),
        },
        {
            id: 'attached',
            header: 'Attached',
            align: 'end',
            priority: 4,
            sortKey: 'attached',
            className: 'tabular-nums',
            cell: (network) =>
                network.containerIds.length === 0 ? (
                    <span className="text-muted-foreground">unused</span>
                ) : (
                    `${formatNumber(network.containerIds.length)} container${network.containerIds.length === 1 ? '' : 's'}`
                ),
        },
        {
            id: 'created',
            header: 'Created',
            priority: 5,
            sortKey: 'created',
            cell: (network) => (
                <Time
                    iso={network.createdAt}
                    className="text-muted-foreground text-sm"
                />
            ),
        },
    ]

    const shell = (
        <DataTableShell
            label="Networks on this node"
            rows={rows}
            columns={columns}
            rowKey={(network) => network.id}
            sort={{ key: sort.key, dir: sort.direction }}
            onSortChange={onSortChange}
            stickyHeader
            mobileFamily="B"
            isLoading={isLoading}
            isFetching={isFetching}
            error={error}
            onRetry={onRetry}
            empty={
                <EmptyState
                    title="No networks on this node"
                    reason="No user-defined network exists yet. Docker's built-in bridge, host and none are listed separately below and always exist."
                    docs="storage"
                />
            }
            filtered={{
                active: hasFilters,
                onClear: onClearFilters,
                label: 'No networks match these filters.',
            }}
        />
    )

    if (builtIn.length === 0) return shell

    return (
        <div className="space-y-6">
            {shell}
            <section aria-labelledby="built-in-networks" className="space-y-2">
                <h2
                    id="built-in-networks"
                    className="text-sm font-medium tracking-wide"
                >
                    Built-in
                </h2>
                <p className="text-muted-foreground max-w-prose text-sm">
                    Docker creates these on every node and does not allow
                    removing them, so they never appear under Unused.
                </p>
                <DataTableShell
                    label="Built-in networks"
                    rows={builtIn}
                    columns={columns}
                    rowKey={(network) => network.id}
                    sort={{ key: sort.key, dir: sort.direction }}
                    onSortChange={onSortChange}
                    mobileFamily="B"
                    empty={null}
                />
            </section>
        </div>
    )
}
