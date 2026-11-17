'use client'

import { HardDrive } from 'lucide-react'

import type { DockerVolume } from '@deployer/contracts-entities'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, FilteredEmptyState } from '@/components/dashboard'

import { DockerCopyButton } from '../../_components/docker-copy-button'
import { DockerTableSkeleton } from '../../_components/docker-loading-states'
import { DockerRelativeTime } from '../../_components/docker-relative-time'
import { DockerVolumeDetailModalTrigger } from '../../_components/docker-volume-detail-modal'
import { formatBytes, shortId } from '../../_utils/format'
import { isVolumeInUse } from '../_utils/volumes'

const LINK_BUTTON =
    'inline-flex h-8 items-center rounded-md border border-border/60 px-3 text-sm hover:bg-muted hover:no-underline'

export function VolumesTable({
    rows,
    isLoading,
    hasFilters,
    totalCount,
    onClearFilters,
}: {
    rows: readonly DockerVolume[]
    isLoading: boolean
    hasFilters: boolean
    totalCount: number
    onClearFilters: () => void
}) {
    if (isLoading)
        return (
            <DockerTableSkeleton
                columns={6}
                label="Loading volumes from this node…"
            />
        )
    if (totalCount === 0) {
        return (
            <EmptyState
                icon={HardDrive}
                title="No volumes on this node"
                description="Named volumes appear here once a container creates or mounts one. Anonymous volumes are listed too."
            />
        )
    }
    if (rows.length === 0 && hasFilters)
        return (
            <FilteredEmptyState
                label="No volumes match these filters."
                onClear={onClearFilters}
            />
        )

    return (
        <>
            {/* Below md the 6-column table becomes cards: name, size, usage, one action. */}
            <ul className="divide-border/60 divide-y md:hidden">
                {rows.map((volume) => {
                    const inUse = isVolumeInUse(volume)
                    return (
                        <li key={volume.id} className="space-y-1.5 px-3 py-3">
                            <DockerVolumeDetailModalTrigger
                                id={volume.id}
                                className="font-mono text-sm font-medium underline-offset-4 hover:underline"
                            >
                                <span className="break-all">{volume.name}</span>
                            </DockerVolumeDetailModalTrigger>
                            <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
                                <span>{formatBytes(volume.sizeBytes)}</span>
                                {inUse ? (
                                    <Badge variant="default">
                                        {volume.usedByContainerIds.length}{' '}
                                        container
                                        {volume.usedByContainerIds.length === 1
                                            ? ''
                                            : 's'}
                                    </Badge>
                                ) : (
                                    <Badge variant="outline">unused</Badge>
                                )}
                                <DockerRelativeTime value={volume.updatedAt} />
                            </div>
                            <DockerVolumeDetailModalTrigger
                                id={volume.id}
                                className={LINK_BUTTON}
                            >
                                Inspect
                            </DockerVolumeDetailModalTrigger>
                        </li>
                    )
                })}
            </ul>

            <div
                role="region"
                tabIndex={0}
                aria-label="Volumes on this node (scrolls horizontally)"
                className="focus-visible:ring-ring/60 hidden max-h-[65dvh] min-h-40 overflow-auto focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset md:block"
            >
                <Table
                    stickyHeader
                    containerClassName="contents"
                    aria-label="Volumes on this node"
                >
                    <TableHeader>
                        <TableRow>
                            <TableHead>Volume</TableHead>
                            <TableHead>Mountpoint</TableHead>
                            <TableHead className="text-right">Size</TableHead>
                            <TableHead>Used by</TableHead>
                            <TableHead>Updated</TableHead>
                            <TableHead>Actions</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {rows.map((volume) => {
                            const inUse = isVolumeInUse(volume)
                            return (
                                <TableRow key={volume.id}>
                                    <TableCell>
                                        <DockerVolumeDetailModalTrigger
                                            id={volume.id}
                                            className="font-mono text-sm font-medium underline-offset-4 hover:underline"
                                        >
                                            <span className="break-all">
                                                {volume.name}
                                            </span>
                                        </DockerVolumeDetailModalTrigger>
                                        <div className="text-muted-foreground flex items-center gap-1 text-xs">
                                            <span>{volume.driver}</span>
                                            <code
                                                className="font-mono"
                                                title={volume.id}
                                            >
                                                {volume.id.length > 20
                                                    ? shortId(volume.id, 12)
                                                    : volume.id}
                                            </code>
                                            <DockerCopyButton
                                                value={volume.id}
                                                label="volume ID"
                                            />
                                        </div>
                                    </TableCell>
                                    <TableCell>
                                        {volume.mountpoint ? (
                                            <span className="inline-flex items-center gap-1">
                                                <code
                                                    className="max-w-56 truncate font-mono text-xs"
                                                    title={volume.mountpoint}
                                                >
                                                    {volume.mountpoint}
                                                </code>
                                                <DockerCopyButton
                                                    value={volume.mountpoint}
                                                    label="mountpoint"
                                                />
                                            </span>
                                        ) : (
                                            <span className="text-muted-foreground">
                                                —
                                            </span>
                                        )}
                                    </TableCell>
                                    <TableCell
                                        className="text-right tabular-nums"
                                        title={
                                            volume.sizeBytes === null
                                                ? 'The engine did not report a size for this volume'
                                                : undefined
                                        }
                                    >
                                        {formatBytes(volume.sizeBytes)}
                                    </TableCell>
                                    <TableCell>
                                        {inUse ? (
                                            <Badge
                                                variant="default"
                                                title="Removing a volume that containers use would break them"
                                            >
                                                {
                                                    volume.usedByContainerIds
                                                        .length
                                                }{' '}
                                                container
                                                {volume.usedByContainerIds
                                                    .length === 1
                                                    ? ''
                                                    : 's'}
                                            </Badge>
                                        ) : (
                                            <Badge variant="outline">
                                                unused
                                            </Badge>
                                        )}
                                    </TableCell>
                                    <TableCell className="text-muted-foreground text-sm">
                                        <DockerRelativeTime
                                            value={volume.updatedAt}
                                        />
                                    </TableCell>
                                    <TableCell>
                                        <div className="flex flex-wrap gap-1.5">
                                            <DockerVolumeDetailModalTrigger
                                                id={volume.id}
                                                className={LINK_BUTTON}
                                            >
                                                Inspect
                                            </DockerVolumeDetailModalTrigger>
                                        </div>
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
