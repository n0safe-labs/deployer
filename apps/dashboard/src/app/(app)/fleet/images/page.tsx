'use client'

import { useState } from 'react'

import {
    Bytes,
    Button,
    Checkbox,
    ConfirmDialog,
    DataTable,
    EmptyState,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    ReadError,
    SearchInput,
    Sheet,
    SheetContent,
    Time,
} from '@deployer/ui/dashboard'

import { useFleetImages, usePruneImages } from '@/domains/fleet/hooks'
import { ImageScanPanel } from '@/domains/swarm/components/image-scan-panel'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { FleetTabs } from '../_components/fleet-tabs'

import { PullImageSheet } from './_components/pull-image-sheet'
import {
    FleetScanPolicyPanel,
    FleetScanRollupPanel,
} from './_components/scan-ops-panels'

const LIST = {
    q: param.string(),
    offset: param.int(0, { min: 0 }),
    limit: param.int(50, { min: 1, max: 200 }),
}

export default function FleetImagesPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const query = useFleetImages(state)
    const data = query.data
    const retry = () => void query.refetch()
    const prune = usePruneImages()
    const [pruning, setPruning] = useState(false)
    const [pulling, setPulling] = useState(false)
    const [all, setAll] = useState(false)
    const [scanning, setScanning] = useState<{
        id: string
        name: string
    } | null>(null)

    return (
        <PageFrame>
            <PageHeader
                title="Images"
                description="The images on this console node’s Docker engine."
                actions={
                    <div className="flex flex-wrap gap-2">
                        <Button
                            onClick={() => {
                                setPulling(true)
                            }}
                        >
                            Pull image
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setPruning(true)
                            }}
                        >
                            Remove unused images
                        </Button>
                    </div>
                }
            />
            <FleetTabs />
            <FleetScanRollupPanel />
            <FleetScanPolicyPanel />
            <DataTable
                caption="Images on this console node"
                rows={data?.items ?? []}
                getRowId={(image) => image.id}
                columns={[
                    {
                        id: 'name',
                        header: 'Image',
                        primary: true,
                        cell: (image) => image.name,
                    },
                    {
                        id: 'tag',
                        header: 'Tag',
                        cell: (image) => (
                            <span className="font-mono text-xs">
                                {image.tag ?? 'untagged'}
                            </span>
                        ),
                    },
                    {
                        id: 'size',
                        header: 'Size',
                        align: 'end',
                        cell: (image) => <Bytes value={image.sizeBytes} />,
                    },
                    {
                        id: 'digest',
                        header: 'Digest',
                        hideBelow: 'lg',
                        cell: (image) => (
                            <span className="font-mono text-xs">
                                {image.digest === null
                                    ? '—'
                                    : image.digest.slice(0, 19)}
                            </span>
                        ),
                    },
                    {
                        id: 'seen',
                        header: 'Last seen',
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (image) => <Time value={image.lastSeenAt} />,
                    },
                ]}
                rowActions={(image) => [
                    {
                        label: 'View security scan',
                        onSelect: () => {
                            setScanning({
                                id: image.id,
                                name: `${image.name}:${image.tag ?? 'untagged'}`,
                            })
                        },
                    },
                ]}
                rowActionsLabel={(image) => `Actions for ${image.name}`}
                toolbar={
                    <SearchInput
                        className="max-w-xs"
                        aria-label="Search images"
                        placeholder="Search by repository"
                        value={state.q}
                        onValueChange={(q) => {
                            set({ q })
                        }}
                        debounceMs={250}
                    />
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the images" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    data?.notChecked.includes('images') ? (
                        <NotChecked
                            sources={['the images on this node']}
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No image matches"
                        hint="Images appear here after a release pulls or builds one on this node."
                        action={
                            <Button variant="secondary" onClick={reset}>
                                Clear search
                            </Button>
                        }
                    />
                }
                footer={
                    <Pagination
                        offset={state.offset}
                        limit={state.limit}
                        {...(data?.total == null
                            ? { count: data?.items.length ?? 0 }
                            : { total: data.total })}
                        disabled={query.isFetching}
                        onOffsetChange={(offset) => {
                            set({ offset })
                        }}
                        onLimitChange={(limit) => {
                            set({ limit, offset: 0 })
                        }}
                    />
                }
            />
            <Sheet
                open={scanning !== null}
                onOpenChange={(open) => {
                    if (!open) setScanning(null)
                }}
            >
                <SheetContent
                    title="Security scan"
                    {...(scanning === null
                        ? {}
                        : { description: scanning.name })}
                    size="xl"
                >
                    {scanning === null ? null : (
                        <ImageScanPanel
                            imageId={scanning.id}
                            imageName={scanning.name}
                        />
                    )}
                </SheetContent>
            </Sheet>
            <PullImageSheet open={pulling} onOpenChange={setPulling} />
            <ConfirmDialog
                open={pruning}
                onOpenChange={(open) => {
                    setPruning(open)
                    if (!open) setAll(false)
                }}
                title="Remove unused images from this node?"
                consequence="Images nothing uses are deleted from this node’s engine and the space is freed. A release that needs one pulls it again."
                confirmLabel="Remove unused images"
                destructive
                pending={prune.pending}
                onConfirm={() => prune.mutateAsync(all)}
            >
                <Checkbox
                    checked={all}
                    onCheckedChange={(next) => {
                        setAll(next)
                    }}
                    label="Also remove tagged images that no container uses"
                    description="Without this, only dangling images are removed."
                />
            </ConfirmDialog>
        </PageFrame>
    )
}
