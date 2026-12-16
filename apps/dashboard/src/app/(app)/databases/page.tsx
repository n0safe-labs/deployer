'use client'

import { Database, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useMemo } from 'react'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    Button,
    clampOffset,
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
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import { savedViewAllowedFilterKeys } from '@deployer/bff-contracts/modules/saved-views'
import {
    useDatabaseProjectChoices,
    useDatabases,
} from '@/domains/databases/hooks'
import {
    DATABASE_ENGINE_FILTERS,
    DATABASE_ENGINE_OPTIONS,
    DATABASE_STATUS_FILTERS,
    databaseListInput,
    databaseStatus,
    engineLabel,
    normalizeDatabaseSort,
} from '@/domains/databases/model'
import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import { serialiseFilters } from '@/domains/saved-views/models'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { DatabasesDatabaseId } from '@/routes'
import { usePush } from '@/routes/hooks'

import { CreateDatabaseSheet } from './_components/create-database-sheet'

const LIST = {
    q: param.string(),
    engine: param.oneOf(DATABASE_ENGINE_FILTERS, 'all'),
    status: param.oneOf(DATABASE_STATUS_FILTERS, 'all'),
    project: param.string(),
    sort: param.sort({ id: 'updatedAt', direction: 'desc' }),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
    create: param.bool(false),
}

const ALL = 'all'

const STATUS_LABEL = new Map([
    ['all', 'All statuses'],
    ['provisioning', 'Provisioning'],
    ['running', 'Provisioned'],
    ['stopped', 'Stopped'],
    ['failed', 'Failed'],
    ['removing', 'Removing'],
])

function savedString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

function parseSavedSort(value: unknown) {
    const fallback = { id: 'updatedAt', direction: 'desc' as const }
    if (typeof value !== 'string') return fallback
    const at = value.lastIndexOf(':')
    if (at <= 0) return fallback
    return normalizeDatabaseSort({
        id: value.slice(0, at),
        direction: value.slice(at + 1) === 'asc' ? 'asc' : 'desc',
    })
}

function projectLabel(
    projects: readonly { value: string; label: string }[],
    projectId: string | null
): string {
    if (projectId === null) return '—'
    return (
        projects.find((project) => project.value === projectId)?.label ??
        `Project ${projectId.slice(0, 8)}`
    )
}

/**
 * Managed databases: real Swarm services with persistent volumes, not templates or
 * drafts. The list is a filtered server read; a row opens the database's own console.
 */
export default function DatabasesPage() {
    const pushDatabase = usePush(DatabasesDatabaseId)
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const choices = useDatabaseProjectChoices()
    const query = useDatabases(
        useMemo(
            () =>
                databaseListInput({
                    q: state.q,
                    engine: state.engine,
                    status: state.status,
                    projectId: state.project,
                    sort: state.sort,
                    offset: state.offset,
                    limit: state.limit,
                }),
            [
                state.q,
                state.engine,
                state.status,
                state.project,
                state.sort,
                state.offset,
                state.limit,
            ]
        )
    )
    const rows = query.data?.data ?? []
    const total = query.data?.meta.total ?? 0

    // A page past the end (a row was deleted) returns to the last page that exists.
    useEffect(() => {
        if (rows.length === 0 && total > 0 && state.offset > 0) {
            set({ offset: clampOffset(state.offset, state.limit, total) })
        }
    }, [rows.length, total, state.offset, state.limit, set])

    const projects = choices.options
    const filtersActive =
        state.q !== '' ||
        state.engine !== 'all' ||
        state.status !== 'all' ||
        state.project !== ''

    const columns: DataTableColumn<ManagedDatabase>[] = [
        {
            id: 'name',
            header: 'Database',
            primary: true,
            sortable: true,
            cell: (database) => (
                <span className="flex min-w-0 flex-col gap-0.5">
                    <AppLink
                        href={DatabasesDatabaseId({ databaseId: database.id })}
                        className="truncate font-medium hover:underline"
                    >
                        {database.name}
                    </AppLink>
                    <span className="text-muted-foreground font-mono text-xs">
                        {database.image}
                    </span>
                </span>
            ),
        },
        {
            id: 'engine',
            header: 'Engine',
            sortable: true,
            cell: (database) => engineLabel(database.engine),
        },
        {
            id: 'status',
            header: 'Status',
            cell: (database) => (
                <StatusMark {...databaseStatus(database.status)} />
            ),
        },
        {
            id: 'project',
            header: 'Project',
            hideBelow: 'md',
            cell: (database) => (
                <span className="text-muted-foreground">
                    {projectLabel(projects, database.projectId)}
                </span>
            ),
        },
        {
            id: 'createdAt',
            header: 'Created',
            align: 'end',
            sortable: true,
            hideBelow: 'lg',
            cell: (database) => <Time value={database.createdAt} />,
        },
        {
            id: 'updatedAt',
            header: 'Updated',
            align: 'end',
            sortable: true,
            hideBelow: 'md',
            cell: (database) => <Time value={database.updatedAt} />,
        },
    ]

    const toolbar = (
        <div className="flex flex-wrap items-center gap-3">
            <SearchInput
                className="w-full sm:w-64"
                aria-label="Search databases by name"
                placeholder="Search databases"
                value={state.q}
                onValueChange={(q) => {
                    set({ q })
                }}
                debounceMs={250}
            />
            <Select
                aria-label="Engine"
                className="w-full sm:w-44"
                value={state.engine}
                onValueChange={(value) => {
                    set({
                        engine:
                            DATABASE_ENGINE_FILTERS.find(
                                (engine) => engine === value
                            ) ?? 'all',
                    })
                }}
                options={[
                    { value: ALL, label: 'All engines' },
                    ...DATABASE_ENGINE_OPTIONS.map((engine) => ({
                        value: engine.value,
                        label: engine.label,
                    })),
                ]}
            />
            <Select
                aria-label="Status"
                className="w-full sm:w-44"
                value={state.status}
                onValueChange={(value) => {
                    set({
                        status:
                            DATABASE_STATUS_FILTERS.find(
                                (status) => status === value
                            ) ?? 'all',
                    })
                }}
                options={DATABASE_STATUS_FILTERS.map((status) => ({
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
                screen="databases"
                projectId={state.project === '' ? undefined : state.project}
                currentFilters={serialiseFilters(
                    savedViewAllowedFilterKeys.databases,
                    {
                        q: state.q,
                        engine: state.engine,
                        status: state.status,
                        project: state.project,
                        sort:
                            state.sort === null
                                ? null
                                : `${state.sort.id}:${state.sort.direction}`,
                    }
                )}
                filtersActive={filtersActive}
                onApply={(view) => {
                    const filters = view.filters
                    const engine = savedString(filters.engine)
                    const status = savedString(filters.status)
                    set({
                        q: savedString(filters.q),
                        engine: (
                            DATABASE_ENGINE_FILTERS as readonly string[]
                        ).includes(engine)
                            ? (engine as (typeof DATABASE_ENGINE_FILTERS)[number])
                            : 'all',
                        status: (
                            DATABASE_STATUS_FILTERS as readonly string[]
                        ).includes(status)
                            ? (status as (typeof DATABASE_STATUS_FILTERS)[number])
                            : 'all',
                        project: savedString(filters.project),
                        sort: parseSavedSort(filters.sort),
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

    const empty = (
        <EmptyState
            icon={Database}
            title={
                filtersActive
                    ? 'No database matches'
                    : 'No managed database yet'
            }
            hint={
                filtersActive
                    ? 'Change the search or the filters, or clear them to see every database.'
                    : 'A managed database is a real Swarm service with a persistent volume. Create one to run Postgres, MySQL, MariaDB, MongoDB or Redis beside your services.'
            }
            action={
                filtersActive ? (
                    <Button onClick={reset}>Clear filters</Button>
                ) : (
                    <Button
                        variant="primary"
                        onClick={() => {
                            set({ create: true })
                        }}
                    >
                        <Plus aria-hidden />
                        New database
                    </Button>
                )
            }
        />
    )

    return (
        <PageFrame>
            <PageHeader
                title="Databases"
                description="Managed Postgres, MySQL, MariaDB, MongoDB and Redis. Each one is a real Swarm service with its own persistent volume and a one-shot connection reveal. Status is the runtime's recorded lifecycle state, not a live Swarm task probe."
                actions={
                    <Button
                        variant="primary"
                        onClick={() => {
                            set({ create: true })
                        }}
                    >
                        <Plus aria-hidden />
                        New database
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
                <Panel title="Databases" padded>
                    <div className="space-y-4">
                        {isForbiddenError(query.error) ? (
                            <InlineAlert
                                tone="warn"
                                title="The global list is operator-only"
                            >
                                This account can read the databases of a project
                                it belongs to. Choose a project in the filters
                                below to load that project&apos;s databases; the
                                unfiltered list is reserved for operators.
                            </InlineAlert>
                        ) : null}
                        {toolbar}
                        {isForbiddenError(query.error) ? null : (
                            <ReadError
                                what="the managed databases"
                                onRetry={() => {
                                    void query.refetch()
                                }}
                            />
                        )}
                    </div>
                </Panel>
            ) : (
                <DataTable
                    caption="Managed databases"
                    rows={rows}
                    getRowId={(database) => database.id}
                    columns={columns}
                    sort={state.sort}
                    onSortChange={(sort) => {
                        set({ sort })
                    }}
                    pending={query.isPending || query.isFetching}
                    toolbar={toolbar}
                    empty={empty}
                    onRowClick={(database) => {
                        pushDatabase({ databaseId: database.id })
                    }}
                    rowActions={(database) => [
                        {
                            label: 'Open database',
                            href: DatabasesDatabaseId({
                                databaseId: database.id,
                            }),
                        },
                    ]}
                    rowActionsLabel={(database) =>
                        `Actions for ${database.name}`
                    }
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

            <CreateDatabaseSheet
                open={state.create}
                onOpenChange={(open) => {
                    set({ create: open })
                }}
                onCreated={(database) => {
                    set({ create: false })
                    pushDatabase({ databaseId: database.id })
                }}
            />
        </PageFrame>
    )
}
