'use client'

import { useState } from 'react'

import {
    Bytes,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    ReadError,
    SearchInput,
    Select,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    useFleetOverview,
    useFleetVolumes,
    useRemoveVolume,
} from '@/domains/fleet/hooks'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { FleetTabs } from '../_components/fleet-tabs'

const LIST = {
    q: param.string(),
    nodeId: param.string(),
    offset: param.int(0, { min: 0 }),
    limit: param.int(50, { min: 1, max: 200 }),
}

export default function FleetVolumesPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const overview = useFleetOverview()
    const nodeOptions = [
        { value: '', label: 'All nodes' },
        ...(overview.data?.nodes ?? []).map((node) => ({
            value: node.id,
            label: node.name,
        })),
        ...(state.nodeId !== '' &&
        !(overview.data?.nodes ?? []).some((node) => node.id === state.nodeId)
            ? [{ value: state.nodeId, label: state.nodeId }]
            : []),
    ]
    const query = useFleetVolumes({
        q: state.q,
        nodeId: state.nodeId,
        offset: state.offset,
        limit: state.limit,
    })
    const data = query.data
    const retry = () => void query.refetch()
    const remove = useRemoveVolume()
    const [removing, setRemoving] = useState<{
        nodeId: string | null
        name: string
        createdAt: string
    } | null>(null)

    return (
        <PageFrame>
            <PageHeader
                title="Volumes"
                description="Volumes reported by the fleet's Docker engines, and how many containers use each. Removal runs on this console node's engine and is refused when a same-named volume there has a different identity."
            />
            <FleetTabs />
            <DataTable
                caption="Volumes"
                rows={data?.items ?? []}
                getRowId={(volume) => volume.id}
                rowActions={(volume) => [
                    {
                        label: 'Remove volume',
                        disabled: !volume.removable,
                        onSelect: () => {
                            setRemoving({
                                nodeId: volume.nodeId,
                                name: volume.name,
                                createdAt: volume.createdAt,
                            })
                        },
                        tone: 'danger' as const,
                    },
                ]}
                rowActionsLabel={(volume) => `Actions for ${volume.name}`}
                columns={[
                    {
                        id: 'name',
                        header: 'Volume',
                        primary: true,
                        cell: (volume) => volume.name,
                    },
                    {
                        id: 'node',
                        header: 'Node',
                        hideBelow: 'md',
                        cell: (volume) =>
                            volume.nodeName ?? volume.nodeId ?? 'Not recorded',
                    },
                    {
                        id: 'driver',
                        header: 'Driver',
                        hideBelow: 'sm',
                        cell: (volume) => volume.driver,
                    },
                    {
                        id: 'use',
                        header: 'In use',
                        cell: (volume) => (
                            <StatusMark
                                tone={volume.usedBy > 0 ? 'live' : 'idle'}
                                word={
                                    volume.usedBy > 0
                                        ? `Used by ${String(volume.usedBy)}`
                                        : 'Not in use'
                                }
                            />
                        ),
                    },
                    {
                        id: 'removal',
                        header: 'Removal',
                        hideBelow: 'md',
                        cell: (volume) =>
                            volume.removable ? (
                                <span className="text-muted-foreground">
                                    Available
                                </span>
                            ) : (
                                (volume.removeBlockedReason ?? 'Not available')
                            ),
                    },
                    {
                        id: 'size',
                        header: 'Size',
                        align: 'end',
                        cell: (volume) => <Bytes value={volume.sizeBytes} />,
                    },
                    {
                        id: 'mount',
                        header: 'Mount point',
                        hideBelow: 'lg',
                        cell: (volume) => (
                            <span className="font-mono text-xs">
                                {volume.mountpoint ?? '—'}
                            </span>
                        ),
                    },
                    {
                        id: 'created',
                        header: 'Created',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (volume) => <Time value={volume.createdAt} />,
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search volumes"
                            placeholder="Search by name"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={250}
                        />
                        <Select
                            value={state.nodeId}
                            onValueChange={(nodeId) => {
                                set({ nodeId })
                            }}
                            options={nodeOptions}
                        />
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the volumes" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    data?.notChecked.includes('volumes') ? (
                        <NotChecked
                            sources={['the volumes on this node']}
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No volume matches"
                        hint="Volumes appear here when a service asks for persistent storage on this node."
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
            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={
                    removing === null
                        ? 'Remove volume'
                        : `Remove volume ${removing.name}?`
                }
                consequence={
                    removing?.nodeId == null ? (
                        'The volume and everything stored in it are deleted. This cannot be undone.'
                    ) : (
                        <>
                            Removal runs on the engine of node{' '}
                            <span className="text-foreground font-mono text-xs">
                                {removing.nodeId}
                            </span>
                            . The volume and everything stored in it are deleted
                            there, and this cannot be undone.
                        </>
                    )
                }
                confirmLabel="Remove volume"
                confirmPhrase={removing?.name}
                destructive
                pending={remove.pending}
                onConfirm={async () => {
                    if (removing?.nodeId == null) return
                    await remove.mutateAsync({
                        nodeId: removing.nodeId,
                        name: removing.name,
                        createdAt: removing.createdAt,
                    })
                    setRemoving(null)
                }}
            />
        </PageFrame>
    )
}
