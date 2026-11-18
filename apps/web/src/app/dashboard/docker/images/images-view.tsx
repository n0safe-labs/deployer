'use client'

import { useQuery } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { z } from 'zod'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { DesktopOnly, EmptyState, PageFrame } from '@/components/dashboard'
import {
    DataTableShell,
    type DataTableSort,
} from '@/components/data-table/DataTableShell'
import { dockerEndpoints } from '@/domains/docker/endpoints'
import { useDockerPruneImages } from '@/domains/docker/hooks'
import { useDockerLiveRefetch } from '@/domains/docker/use-docker-live'
import { formatBytes, formatNumber } from '@/lib/format'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { formatSort, listQuerySchema, useListQuery } from '@/lib/query'
import {
    AuthDashboardDockerImagesImageId,
    AuthDashboardProjects,
} from '@/routes'

import { useDockerNode } from '../_components/docker-node-context'

import { ImagesToolbar } from './_components/images-toolbar'
import { PruneImagesDialog } from './_components/prune-images-dialog'
import { imageColumns } from './columns'
import {
    IMAGE_PAGE_SIZE,
    PRUNE_PREVIEW_INPUT,
    imageListInput,
    imageListSort,
    summarizePrunePreview,
    type DockerImageRow,
} from './models'

/**
 * The URL's four filters over the shared grammar (wave-4/22 §3.1): the grammar
 * keys keep their defaults, so a hand-edited `?status=` cannot become a typed
 * value this page would then claim to honour, and `view` keeps its enum.
 */
const imageListQuery = listQuerySchema.extend({
    view: z.enum(['all', 'dangling']).default('all'),
})

const HEADER = {
    eyebrow: 'Docker',
    title: 'Images',
} as const

export function ImagesSkeleton() {
    return <PageFrame template="list" {...HEADER} shape="table" rows={8} />
}

/**
 * Images on this node's engine (wave-4/12 §3).
 *
 * One read: the contract's list, paged and sorted by the API. Nothing here
 * joins deployments, derives `failed` from a run window, or slices a 100-row
 * array — those were three separate readings of one table (AUDIT F2, F3, F5).
 */
export function ImagesView() {
    // The URL is the only state: search, view, sort and page survive reload.
    const query = useListQuery(imageListQuery, { mode: 'ledger' })
    const view = query.params.view
    const order = imageListSort(query.params.sort)
    const input = useMemo(
        () =>
            imageListInput({
                q: query.params.q,
                view,
                sort: query.params.sort,
                page: query.params.page,
            }),
        [query.params.q, query.params.page, query.params.sort, view]
    )

    const imagesQuery = useQuery(
        dockerEndpoints.images.list.queryOptions({ input })
    )
    useDockerLiveRefetch({
        on: {
            image: [
                'create',
                'delete',
                'prune',
                'tag',
                'untag',
                'import',
                'load',
                'pull',
            ],
        },
        onData: () => {
            void imagesQuery.refetch()
        },
    })
    const refresh = () => {
        void imagesQuery.refetch()
    }

    const { nodeName } = useDockerNode()
    const columns = useMemo(() => imageColumns(), [])
    const rows: readonly DockerImageRow[] = imagesQuery.data?.data ?? []
    const total = imagesQuery.data?.meta.total ?? 0
    const pages = Math.max(1, Math.ceil(total / IMAGE_PAGE_SIZE))
    const filtering = query.params.q.trim() !== '' || view !== 'all'

    const [pruneOpen, setPruneOpen] = useState(false)
    const pruneMutation = useDockerPruneImages()
    const pruneError = pruneMutation.error
        ? getErrorMessage(pruneMutation.error)
        : null
    // The preview reads the engine's untagged set only while the dialog is open:
    // the count is the contract's `meta.total`, so it is the whole set, not this
    // page, and the dialog refuses to prune until that read lands.
    const previewQuery = useQuery({
        ...dockerEndpoints.images.list.queryOptions({
            input: PRUNE_PREVIEW_INPUT,
        }),
        enabled: pruneOpen,
        staleTime: 0,
    })
    const preview = previewQuery.data
        ? summarizePrunePreview(
              previewQuery.data.data,
              previewQuery.data.meta.total
          )
        : null
    const previewError = previewQuery.error
        ? getErrorMessage(previewQuery.error)
        : null

    const clearFilters = () => {
        query.set({ q: '', view: 'all' })
    }

    const sort: DataTableSort = { key: order.key, dir: order.dir }

    return (
        <PageFrame
            template="list"
            {...HEADER}
            description={
                <>
                    <span className="tabular-nums">
                        {formatNumber(total)}
                    </span>{' '}
                    {total === 1 ? 'image' : 'images'} on {nodeName}
                    {view === 'dangling' ? ' · untagged only' : ''}
                </>
            }
            actions={
                /*
                 * Prune is a bulk delete of everything untagged (wave-4/39
                 * §3.1): the preview is a table of digests, and there is no
                 * undo. Readable on a phone, refused on one.
                 */
                <DesktopOnly
                    note={
                        <span>
                            Pruning needs a desktop — the preview is a table of
                            digests and there is no undo.
                        </span>
                    }
                >
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                            pruneMutation.reset()
                            setPruneOpen(true)
                        }}
                    >
                        <Trash2 aria-hidden />
                        Prune dangling images…
                    </Button>
                </DesktopOnly>
            }
        >
            <div className="space-y-3">
                <ImagesToolbar
                    q={query.params.q}
                    view={view}
                    onSearch={(q) => {
                        query.set({ q })
                    }}
                    onViewChange={(next) => {
                        query.set({ view: next })
                    }}
                    onRefresh={refresh}
                    isFetching={imagesQuery.isFetching}
                />

                <DataTableShell
                    label="Images"
                    caption={`${formatNumber(total)} image${total === 1 ? '' : 's'}${
                        pages > 1
                            ? ` · page ${String(query.params.page)} of ${String(pages)}`
                            : ''
                    }`}
                    captionHidden={false}
                    rows={rows}
                    columns={columns}
                    rowKey={(image) => image.id}
                    rowHref={(image) =>
                        AuthDashboardDockerImagesImageId({
                            imageId: image.id,
                        })
                    }
                    density="compact"
                    stickyHeader
                    sort={sort}
                    onSortChange={(next) => {
                        query.set({ sort: formatSort(next.key, next.dir) })
                    }}
                    isLoading={imagesQuery.isPending}
                    isFetching={imagesQuery.isFetching}
                    error={imagesQuery.error}
                    onRetry={refresh}
                    pager={{
                        page: query.params.page,
                        pageSize: IMAGE_PAGE_SIZE,
                        total,
                        onPageChange: (page) => {
                            query.set({ page })
                        },
                    }}
                    mobileFamily="A"
                    empty={
                        <EmptyState
                            title="No images on this engine"
                            reason="Images appear after a pull, a build or a deployment. Deploy a service to build the first one."
                            scope={`on ${nodeName}`}
                            action={{
                                label: 'Open projects',
                                href: AuthDashboardProjects(),
                            }}
                        />
                    }
                    filtered={{
                        active: filtering,
                        onClear: clearFilters,
                        label: 'No images match this view.',
                    }}
                />
            </div>

            <PruneImagesDialog
                open={pruneOpen}
                onOpenChange={setPruneOpen}
                nodeName={nodeName}
                preview={preview}
                reading={previewQuery.isFetching}
                previewError={previewError}
                pending={pruneMutation.isPending}
                error={pruneError}
                onConfirm={async () => {
                    const result = await pruneMutation.mutateAsync({
                        all: false,
                    })
                    const title =
                        result.reclaimedBytes > 0
                            ? `Freed ${formatBytes(result.reclaimedBytes)}`
                            : 'Nothing to reclaim'
                    notify.done(
                        title,
                        result.deleted.length === 0
                            ? 'The engine removed no image entries.'
                            : `${formatNumber(result.deleted.length)} image ${result.deleted.length === 1 ? 'entry' : 'entries'} removed by the engine.`
                    )
                    // The list refreshes from the hook's declared invalidation.
                    setPruneOpen(false)
                }}
            />
        </PageFrame>
    )
}
