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
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useFleetVolumes, useRemoveVolume } from '@/domains/fleet/hooks'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

import { FleetTabs } from '../_components/fleet-tabs'

const LIST = {
    q: param.string(),
    offset: param.int(0, { min: 0 }),
    limit: param.int(50, { min: 1, max: 200 }),
}

export default function FleetVolumesPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const query = useFleetVolumes(state)
    const data = query.data
    const retry = () => void query.refetch()
    const remove = useRemoveVolume()
    const [removing, setRemoving] = useState<{
        name: string
        usedBy: number
    } | null>(null)

    return (
        <PageFrame>
            <PageHeader
                title="Volumes"
                description="The storage volumes on this node’s Docker engine, and how many containers use each."
            />
            <FleetTabs />
            <DataTable
                caption="Volumes on this node"
                rows={data?.items ?? []}
                getRowId={(volume) => volume.id}
                rowActions={(volume) => [
                    {
                        label: 'Remove volume',
                        onSelect: () => {
                            setRemoving({
                                name: volume.name,
                                usedBy: volume.usedBy,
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
                title={`Remove ${removing?.name ?? 'this volume'}?`}
                consequence={
                    removing !== null && removing.usedBy > 0
                        ? 'A container still uses this volume, so the engine will refuse. Stop the container first, then remove it. The data cannot be recovered.'
                        : 'The volume and everything stored in it are deleted from this node. This cannot be undone.'
                }
                confirmLabel="Remove volume"
                destructive
                pending={remove.pending}
                onConfirm={() => {
                    if (removing === null) return
                    // Let a refusal reach the dialog: it stays open, and the mutation toast
                    // carries the engine's reason instead of the dialog closing silently.
                    return remove.mutateAsync(removing.name)
                }}
            />
        </PageFrame>
    )
}
