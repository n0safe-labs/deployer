'use client'

import { Boxes } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'

import { DataTable } from '@n0safe-labs/ui/components/data-table/data-table'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import {
    EmptyState,
    FilteredEmptyState,
    StatStrip,
    StatStripItem,
} from '@/components/dashboard'
import {
    useDockerDeploymentList,
    useDockerImageEventsStream,
    useDockerImageListSuspense,
    useDockerPruneImages,
} from '@/domains/docker/hooks'

import { DockerEngineError } from '../_components/docker-engine-error'
import { DockerImageDetailModal } from '../_components/docker-image-detail-modal'
import { DockerPageSkeleton } from '../_components/docker-loading-states'

import { ImagesToolbar } from './_components/images-toolbar'
import { PruneImagesDialog } from './_components/prune-images-dialog'
import {
    createImageColumns,
    createImageSubRowColumns,
    createImageTableFetchData,
} from './columns'
import {
    applyImageFilters,
    buildImageActiveFilterChips,
    mapImageSortByToTableSort,
} from './filter-config'
import { buildImageGroupRows, formatBytes, type ImageGroupRow } from './models'

import type { ColumnDef } from '@tanstack/react-table'

const DEPLOYMENT_LIST_INPUT = {
    query: {
    limit: 100,
    offset: 0,
    },
} as const

const IMAGE_LIST_QUERY_SCHEMA = z.object({
    q: z.string().default(''),
    view: z.enum(['all', 'failed', 'popular']).default('all'),
    sortBy: z.enum(['usage', 'name', 'failed', 'lastSeen']).default('usage'),
    sortDirection: z.enum(['asc', 'desc']).default('desc'),
})

export function ImagesSkeleton() {
    return (
        <DockerPageSkeleton
            label="Loading images from this node's engine…"
            columns={5}
        />
    )
}

export function ImagesView() {
    const [listQuery, setListQuery] = useSafeQueryParamStatesFromZod(
        IMAGE_LIST_QUERY_SCHEMA
    )
    const [inspectImageId, setInspectImageId] = useState<string | null>(
        null
    )
    const deploymentQuery = useDockerDeploymentList(DEPLOYMENT_LIST_INPUT)
    const imageQuery = useDockerImageListSuspense(DEPLOYMENT_LIST_INPUT)
    useDockerImageEventsStream({ query: {} })
    const deployments = useMemo(
        () => deploymentQuery.data?.data ?? [],
        [deploymentQuery.data]
    )
    const imageEntities = useMemo(
        () => imageQuery.data.data,
        [imageQuery.data]
    )

    const {
        q: searchTerm,
        view: savedView,
        sortBy,
        sortDirection,
    } = listQuery
    const imageGroups = useMemo<ImageGroupRow[]>(
        () => buildImageGroupRows(deployments, imageEntities),
        [deployments, imageEntities]
    )
    const filteredGroups = useMemo(
        () =>
            applyImageFilters(imageGroups, {
                q: searchTerm,
                view: savedView,
            }),
        [imageGroups, savedView, searchTerm]
    )

    const imageColumns = useMemo(() => createImageColumns(), [])

    const imageSubRowColumns = useMemo(
        () =>
            createImageSubRowColumns({
                onOpenImageDetail: setInspectImageId,
            }),
        []
    )
    const imageTableFetchData = useMemo(
        () => createImageTableFetchData(filteredGroups),
        [filteredGroups]
    )
    const tableSortBy = mapImageSortByToTableSort(sortBy)

    // The UI package types getSubRowColumns with the PARENT row type, while the
    // renderer passes the sub-row; this assertion keeps the call site working.
    const subRowColumns = imageSubRowColumns as unknown as ColumnDef<ImageGroupRow>[]

    const failedImages = filteredGroups.filter(
        (group) => group.failed > 0
    ).length
    const loadError = imageQuery.error ?? deploymentQuery.error
    const isRefreshing = imageQuery.isFetching || deploymentQuery.isFetching
    const filtering = searchTerm.trim() !== '' || savedView !== 'all'

    const refresh = () => {
        void imageQuery.refetch()
        void deploymentQuery.refetch()
    }

    // Dangling = untagged. `image.tag === null` is how the engine mapping reports
    // `<none>:<none>`; the engine only prunes those unless told otherwise.
    const pruneCandidates = useMemo(
        () => imageEntities.filter((image) => image.tag === null),
        [imageEntities]
    )
    const pruneBytes = useMemo(
        () =>
            pruneCandidates.reduce(
                (sum, image) => sum + (image.sizeBytes ?? 0),
                0
            ),
        [pruneCandidates]
    )
    const [pruneOpen, setPruneOpen] = useState(false)
    const pruneMutation = useDockerPruneImages({
        onSuccess: (result) => {
            toast.success(
                result.reclaimedBytes > 0
                    ? `Freed ${formatBytes(result.reclaimedBytes)}`
                    : 'Nothing to reclaim',
                {
                    description:
                        result.deleted.length === 0
                            ? 'The engine removed no image entries.'
                            : `${String(result.deleted.length)} image ${result.deleted.length === 1 ? 'entry' : 'entries'} removed by the engine.`,
                }
            )
            setPruneOpen(false)
            refresh()
        },
    })

    return (
        <div className="space-y-4">
            {loadError ? (
                <DockerEngineError
                    what="images"
                    error={loadError}
                    onRetry={refresh}
                    isRetrying={isRefreshing}
                />
            ) : null}

            <section className="border-border/60 bg-card/50 overflow-hidden rounded-xl border">
                <ImagesToolbar
                    filters={{
                        q: searchTerm,
                        view: savedView,
                        sortBy,
                        sortDirection,
                    }}
                    onChange={(patch) => {
                        setListQuery(patch)
                    }}
                    onRefresh={refresh}
                    isRefreshing={isRefreshing}
                    onPrune={() => {
                        pruneMutation.reset()
                        setPruneOpen(true)
                    }}
                    pruneCount={pruneCandidates.length}
                    chips={buildImageActiveFilterChips({
                        q: searchTerm,
                        view: savedView,
                        sortBy,
                        sortDirection,
                    })}
                    exportRows={filteredGroups.map((group) => ({
                        id: group.rowId,
                        repository: group.repositoryKey,
                        tags: group.tagsCount,
                        totalSizeBytes: group.totalSizeBytes,
                        usageCount: group.usageCount,
                        successful: group.successful,
                        failed: group.failed,
                        lastSeenAt: group.lastSeenAt,
                    }))}
                />

                <div className="p-4">
                    {imageGroups.length === 0 && !loadError ? (
                        <EmptyState
                            icon={Boxes}
                            title="No images on this node"
                            description="Images appear after a pull, build or deployment on the node."
                            action={{
                                label: 'Refresh list',
                                onClick: refresh,
                            }}
                        />
                    ) : filteredGroups.length === 0 && filtering ? (
                        <FilteredEmptyState
                            label="No images match these filters."
                            onClear={() => {
                                setListQuery({
                                    q: '',
                                    view: 'all',
                                })
                            }}
                        />
                    ) : (
                        <div className="[&_.table-container]:max-h-[calc(100vh-27rem)] [&_.table-container]:overflow-auto">
                            <DataTable
                                key={`images-table-${tableSortBy}-${sortDirection}`}
                                getColumns={() => imageColumns}
                                getSubRowColumns={() => subRowColumns}
                                fetchDataFn={imageTableFetchData}
                                fetchByIdsFn={() =>
                                    Promise.resolve<ImageGroupRow[]>([])
                                }
                                exportConfig={{
                                    entityName: 'docker-images',
                                    headers: [
                                        'repositoryKey',
                                        'tagsCount',
                                        'totalSizeBytes',
                                        'usageCount',
                                        'failed',
                                        'lastSeenAt',
                                    ],
                                    columnMapping: {
                                        repositoryKey: 'Image',
                                        tagsCount: 'Tags',
                                        totalSizeBytes: 'Size (bytes)',
                                        usageCount: 'Usage',
                                        failed: 'Failed',
                                        lastSeenAt: 'Updated',
                                    },
                                    columnWidths: [
                                        { wch: 40 },
                                        { wch: 8 },
                                        { wch: 14 },
                                        { wch: 10 },
                                        { wch: 8 },
                                        { wch: 24 },
                                    ],
                                    enableCsv: true,
                                    enableExcel: true,
                                }}
                                idField="rowId"
                                pageSizeOptions={[10, 20, 50, 100]}
                                onRowClick={() => undefined}
                                subRowsConfig={{
                                    enabled: true,
                                    mode: 'custom-columns',
                                    subRowsField: 'subRows',
                                    showSubRowHeaders: false,
                                    hideExpandIconWhenSingle: false,
                                }}
                                config={{
                                    enableRowSelection: false,
                                    enableClickRowSelect: false,
                                    enableDateFilter: false,
                                    enableColumnFilters: false,
                                    enableColumnVisibility: true,
                                    enableSearch: false,
                                    enableExport: true,
                                    enableUrlState: false,
                                    enableColumnResizing: true,
                                    enableKeyboardNavigation: true,
                                    defaultSortBy: tableSortBy,
                                    defaultSortOrder: sortDirection,
                                    searchPlaceholder:
                                        'Search images or tags…',
                                    columnResizingTableId:
                                        'docker-images-enhanced-table',
                                    size: 'sm',
                                }}
                            />
                        </div>
                    )}

                    <StatStrip bare className="mt-3">
                        <StatStripItem
                            label="Showing"
                            value={filteredGroups.length}
                            hint={
                                filtering
                                    ? `of ${String(imageGroups.length)}`
                                    : undefined
                            }
                        />
                        <StatStripItem
                            label="With failed deployments"
                            value={failedImages}
                            tone={failedImages > 0 ? 'danger' : undefined}
                        />
                        <StatStripItem
                            label="Used by deployments"
                            value={filteredGroups.reduce(
                                (sum, group) => sum + group.usageCount,
                                0
                            )}
                        />
                        <StatStripItem
                            label="Prunable"
                            value={pruneCandidates.length}
                            hint={
                                pruneCandidates.length > 0
                                    ? `up to ${formatBytes(pruneBytes)}`
                                    : undefined
                            }
                        />
                    </StatStrip>
                </div>
            </section>

            <PruneImagesDialog
                open={pruneOpen}
                onOpenChange={setPruneOpen}
                count={pruneCandidates.length}
                bytes={pruneBytes}
                pending={pruneMutation.isPending}
                error={pruneMutation.error}
                onConfirm={() => {
                    pruneMutation.mutate({ all: false })
                }}
            />

            {inspectImageId ? (
                <DockerImageDetailModal
                    id={inspectImageId}
                    open
                    initialTab="overview"
                    onOpenChange={(open) => {
                        if (!open) setInspectImageId(null)
                    }}
                />
            ) : null}
        </div>
    )
}
