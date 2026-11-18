'use client'

import type { DockerVolume } from '@deployer/contracts-entities'

import { EmptyState } from '@/components/dashboard'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
    type DataTableSort,
} from '@/components/data-table/DataTableShell'
import { formatBytes, formatNumber } from '@/lib/format'

import { isVolumeInUse, type VolumeSort } from '../_utils/volumes'

export function VolumesTable({
    rows,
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
    rows: readonly DockerVolume[]
    sort: VolumeSort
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
    const columns: DataTableColumn<DockerVolume>[] = [
        {
            id: 'volume',
            header: 'Volume',
            priority: 1,
            sortKey: 'name',
            cell: (volume) => (
                <button
                    type="button"
                    aria-label={`Open volume ${volume.name}`}
                    onClick={() => {
                        onOpen(volume.id)
                    }}
                    className="text-left font-mono text-sm font-medium break-all underline-offset-4 hover:underline"
                >
                    {volume.name}
                </button>
            ),
        },
        {
            id: 'mountpoint',
            header: 'Mountpoint',
            priority: 2,
            cell: (volume) =>
                volume.mountpoint === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span
                        className="block max-w-88 truncate font-mono text-xs"
                        title={volume.mountpoint}
                    >
                        {volume.mountpoint}
                    </span>
                ),
        },
        {
            id: 'size',
            header: 'Size',
            align: 'end',
            priority: 3,
            sortKey: 'size',
            className: 'tabular-nums',
            cell: (volume) => formatBytes(volume.sizeBytes),
        },
        {
            id: 'used-by',
            header: 'Used by',
            priority: 4,
            sortKey: 'used-by',
            className: 'tabular-nums',
            cell: (volume) =>
                isVolumeInUse(volume) ? (
                    `${formatNumber(volume.usedByContainerIds.length)} container${volume.usedByContainerIds.length === 1 ? '' : 's'}`
                ) : (
                    <span className="text-muted-foreground">unused</span>
                ),
        },
        {
            id: 'updated',
            header: 'Updated',
            priority: 5,
            sortKey: 'updated',
            cell: (volume) => (
                <Time
                    iso={volume.updatedAt}
                    className="text-muted-foreground text-sm"
                />
            ),
        },
    ]

    return (
        <DataTableShell
            label="Volumes on this node"
            rows={rows}
            columns={columns}
            rowKey={(volume) => volume.id}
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
                    title="No volumes on this node"
                    reason="Named volumes appear once a container creates or mounts one; anonymous volumes are listed too. Nothing on this page creates one."
                    docs="storage"
                />
            }
            filtered={{
                active: hasFilters,
                onClear: onClearFilters,
                label: 'No volumes match these filters.',
            }}
        />
    )
}
