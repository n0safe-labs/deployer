'use client'

import { Boxes, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import type { ServicesStorageBucketView } from '@deployer/bff-contracts'
import {
    Button,
    Bytes,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    PageFrame,
    PageHeader,
    Pagination,
    Panel,
    ReadError,
    SearchInput,
    Select,
    StaleMarker,
    StatusMark,
    Time,
    clampOffset,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import { savedViewAllowedFilterKeys } from '@deployer/bff-contracts/modules/saved-views'
import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import { serialiseFilters } from '@/domains/saved-views/models'
import {
    useDeleteStorageBucket,
    useStorageBuckets,
    useStorageProjectChoices,
} from '@/domains/storage/hooks'
import {
    STORAGE_STATUS_FILTERS,
    bucketStatus,
    storageBucketListQuery,
} from '@/domains/storage/model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { StorageBucketId } from '@/routes'
import { usePush } from '@/routes/hooks'

import { CreateBucketSheet } from './_components/create-bucket-sheet'

const LIST = {
    q: param.string(),
    status: param.oneOf(STORAGE_STATUS_FILTERS, 'all'),
    project: param.string(),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
    create: param.bool(false),
}

const ALL = 'all'

const STATUS_LABEL = new Map<string, string>([
    ['all', 'All statuses'],
    ['provisioning', 'Provisioning'],
    ['ready', 'Ready'],
    ['degraded', 'Degraded'],
    ['failed', 'Failed'],
    ['deleting', 'Deleting'],
])

function savedString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

function projectLabel(
    projects: readonly { value: string; label: string }[],
    projectId: string | null
): string {
    if (projectId === null) return 'Platform'
    return (
        projects.find((project) => project.value === projectId)?.label ??
        `Project ${projectId.slice(0, 8)}`
    )
}

/**
 * Object-storage buckets.
 *
 * The list is a filtered read of the runtime's bucket rows. Creating or
 * deleting is a real backend operation; a typed refusal (no object-storage
 * configuration, a non-empty bucket without force, a missing role) is shown as
 * the runtime wrote it.
 */
export default function StoragePage() {
    const pushBucket = usePush(StorageBucketId)
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const choices = useStorageProjectChoices()
    const query = useStorageBuckets(
        useMemo(
            () =>
                storageBucketListQuery({
                    q: state.q,
                    status: state.status,
                    projectId: state.project,
                    offset: state.offset,
                    limit: state.limit,
                }),
            [state.q, state.status, state.project, state.offset, state.limit]
        )
    )
    const [deleting, setDeleting] = useState<{
        bucket: ServicesStorageBucketView
        force: boolean
    } | null>(null)
    const remove = useDeleteStorageBucket(() => {
        setDeleting(null)
    })

    const rows = query.data?.data ?? []
    const total = query.data?.total ?? 0

    useEffect(() => {
        if (rows.length === 0 && total > 0 && state.offset > 0) {
            set({ offset: clampOffset(state.offset, state.limit, total) })
        }
    }, [rows.length, total, state.offset, state.limit, set])

    const projects = choices.options
    const filtersActive =
        state.q !== '' || state.status !== 'all' || state.project !== ''

    const columns: DataTableColumn<ServicesStorageBucketView>[] = [
        {
            id: 'name',
            header: 'Bucket',
            primary: true,
            cell: (bucket) => (
                <span className="flex min-w-0 flex-col gap-0.5">
                    <AppLink
                        href={StorageBucketId({ bucketId: bucket.id })}
                        className="truncate font-medium hover:underline"
                    >
                        {bucket.name}
                    </AppLink>
                    <span className="text-muted-foreground font-mono text-xs">
                        {bucket.bucketName}
                        {bucket.prefix === null ? '' : `/${bucket.prefix}`}
                    </span>
                </span>
            ),
        },
        {
            id: 'backend',
            header: 'Backend',
            hideBelow: 'md',
            cell: (bucket) =>
                bucket.backend === 'minio' ? 'MinIO' : 'External S3',
        },
        {
            id: 'status',
            header: 'Status',
            cell: (bucket) => <StatusMark {...bucketStatus(bucket.status)} />,
        },
        {
            id: 'project',
            header: 'Project',
            hideBelow: 'md',
            cell: (bucket) => (
                <span className="text-muted-foreground">
                    {projectLabel(projects, bucket.projectId)}
                </span>
            ),
        },
        {
            id: 'size',
            header: 'Size',
            align: 'end',
            hideBelow: 'lg',
            cell: (bucket) => <Bytes value={bucket.sizeBytes} />,
        },
        {
            id: 'createdAt',
            header: 'Created',
            align: 'end',
            sortable: false,
            hideBelow: 'lg',
            cell: (bucket) => <Time value={bucket.createdAt} />,
        },
    ]

    const toolbar = (
        <div className="flex flex-wrap items-center gap-3">
            <SearchInput
                className="w-full sm:w-64"
                aria-label="Search buckets by name"
                placeholder="Search buckets"
                value={state.q}
                onValueChange={(q) => {
                    set({ q })
                }}
                debounceMs={250}
            />
            <Select
                aria-label="Status"
                className="w-full sm:w-44"
                value={state.status}
                onValueChange={(value) => {
                    set({
                        status:
                            STORAGE_STATUS_FILTERS.find(
                                (status) => status === value
                            ) ?? 'all',
                    })
                }}
                options={STORAGE_STATUS_FILTERS.map((status) => ({
                    value: status,
                    label: STATUS_LABEL.get(status) ?? status,
                }))}
            />
            <Select
                aria-label="Project"
                className="w-full sm:w-56"
                value={state.project === '' ? ALL : state.project}
                onValueChange={(value) => {
                    set({ project: value === ALL ? '' : value })
                }}
                options={[
                    { value: ALL, label: 'All projects' },
                    ...projects.map((project) => ({
                        value: project.value,
                        label: project.archived
                            ? `${project.label} (archived)`
                            : project.label,
                    })),
                ]}
            />
            <SavedViewControls
                screen="storage"
                projectId={state.project === '' ? undefined : state.project}
                currentFilters={serialiseFilters(
                    savedViewAllowedFilterKeys.storage,
                    {
                        q: state.q,
                        status: state.status,
                        project: state.project,
                    }
                )}
                filtersActive={filtersActive}
                onApply={(view) => {
                    const filters = view.filters
                    const status = savedString(filters.status)
                    set({
                        q: savedString(filters.q),
                        status: (
                            STORAGE_STATUS_FILTERS as readonly string[]
                        ).includes(status)
                            ? (status as (typeof STORAGE_STATUS_FILTERS)[number])
                            : 'all',
                        project: savedString(filters.project),
                        offset: 0,
                    })
                }}
            />
            <Button
                variant="quiet"
                size="sm"
                onClick={() => {
                    void query.refetch()
                }}
                loading={query.isFetching}
            >
                <RefreshCw aria-hidden />
                Refresh
            </Button>
        </div>
    )

    return (
        <PageFrame>
            <PageHeader
                title="Object storage"
                description="S3-compatible buckets provisioned by the runtime, with their access policy, credential ledger, lifecycle and usage. A bucket is a real backend resource; status is the runtime's recorded lifecycle state."
                actions={
                    <Button
                        variant="primary"
                        onClick={() => {
                            set({ create: true })
                        }}
                    >
                        <Plus aria-hidden />
                        New bucket
                    </Button>
                }
            />

            {query.isError && query.data !== undefined ? (
                <StaleMarker
                    since={query.errorUpdatedAt}
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : null}

            {query.isError && query.data === undefined ? (
                <Panel title="Object storage" padded>
                    <div className="space-y-4">
                        {isForbiddenError(query.error) ? (
                            <InlineAlert
                                tone="warn"
                                title="The global list is operator-only"
                            >
                                This account can read the buckets of a project
                                it belongs to. Choose a project in the filters
                                below to load that project's buckets; the
                                unfiltered list is reserved for operators.
                            </InlineAlert>
                        ) : null}
                        {toolbar}
                        {isForbiddenError(query.error) ? null : (
                            <ReadError
                                what="the object-storage buckets"
                                onRetry={() => {
                                    void query.refetch()
                                }}
                            />
                        )}
                    </div>
                </Panel>
            ) : (
                <DataTable
                    caption="Object-storage buckets"
                    rows={rows}
                    getRowId={(bucket) => bucket.id}
                    columns={columns}
                    pending={query.isPending || query.isFetching}
                    toolbar={toolbar}
                    empty={
                        <EmptyState
                            icon={Boxes}
                            title={
                                filtersActive
                                    ? 'No bucket matches'
                                    : 'No object-storage bucket yet'
                            }
                            hint={
                                filtersActive
                                    ? 'Change the search or the filters, or clear them to see every bucket.'
                                    : 'A bucket is a real S3-compatible bucket plus a sealed per-bucket credential. Create one to give a service object storage.'
                            }
                            action={
                                filtersActive ? (
                                    <Button onClick={reset}>
                                        Clear filters
                                    </Button>
                                ) : (
                                    <Button
                                        variant="primary"
                                        onClick={() => {
                                            set({ create: true })
                                        }}
                                    >
                                        <Plus aria-hidden />
                                        New bucket
                                    </Button>
                                )
                            }
                        />
                    }
                    onRowClick={(bucket) => {
                        pushBucket({ bucketId: bucket.id })
                    }}
                    rowActions={(bucket) => [
                        {
                            label: 'Open bucket',
                            href: StorageBucketId({ bucketId: bucket.id }),
                        },
                        {
                            label: 'Delete bucket…',
                            tone: 'danger' as const,
                            separatorBefore: true,
                            onSelect: () => {
                                setDeleting({ bucket, force: false })
                            },
                        },
                        {
                            label: 'Delete bucket and every object…',
                            tone: 'danger' as const,
                            onSelect: () => {
                                setDeleting({ bucket, force: true })
                            },
                        },
                    ]}
                    rowActionsLabel={(bucket) => `Actions for ${bucket.name}`}
                    link={AppLink}
                    footer={
                        <Pagination
                            offset={state.offset}
                            limit={state.limit}
                            total={total}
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
            )}

            <CreateBucketSheet
                open={state.create}
                onOpenChange={(open) => {
                    set({ create: open })
                }}
                onCreated={(bucket) => {
                    set({ create: false })
                    pushBucket({ bucketId: bucket.id })
                }}
            />

            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleting(null)
                }}
                title={
                    deleting === null
                        ? 'Delete the bucket?'
                        : `Delete ${deleting.bucket.name}?`
                }
                consequence={
                    deleting?.force === true
                        ? 'The runtime deletes every object first, then the backend bucket and its rows. This destroys the data and cannot be undone.'
                        : 'The runtime refuses a bucket that still holds objects. Delete the objects first, or use the force option.'
                }
                confirmLabel={
                    deleting?.force === true
                        ? 'Delete bucket and objects'
                        : 'Delete bucket'
                }
                destructive
                confirmPhrase={deleting?.bucket.name}
                pending={remove.pending}
                onConfirm={async () => {
                    if (deleting === null) return
                    await remove.mutateAsync({
                        bucketId: deleting.bucket.id,
                        force: deleting.force,
                    })
                }}
            />

            {remove.error !== null ? (
                <InlineAlert tone="danger" title="Could not delete the bucket">
                    {remove.error instanceof Error
                        ? remove.error.message
                        : String(remove.error)}
                </InlineAlert>
            ) : null}
        </PageFrame>
    )
}
