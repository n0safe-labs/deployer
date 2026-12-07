'use client'

import { Database, Plus, RefreshCw } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo } from 'react'

import type { ManagedDatabase } from '@deployer/contracts-entities'
import {
    Button,
    clampOffset,
    DataTable,
    EmptyState,
    errorMessage,
    InlineAlert,
    PageFrame,
    PageHeader,
    Pagination,
    Panel,
    ReadError,
    SearchInput,
    Select,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useDatabaseProjectChoices,
    useDatabases,
} from '@/domains/databases/hooks'
import {
    DATABASE_ENGINE_FILTERS,
    DATABASE_ENGINE_OPTIONS,
    DATABASE_STATUS_FILTERS,
    databaseAccess,
    databaseListInput,
    databaseStatus,
    engineLabel,
} from '@/domains/databases/model'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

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
    ['running', 'Running'],
    ['stopped', 'Stopped'],
    ['failed', 'Failed'],
    ['removing', 'Removing'],
])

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
    const router = useRouter()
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
                        href={`/databases/${database.id}`}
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
            id: 'access',
            header: 'Access',
            hideBelow: 'sm',
            cell: (database) => {
                const access = databaseAccess(database)
                return (
                    <span className="flex flex-col gap-0.5">
                        <StatusMark tone={access.tone} word={access.word} />
                        {access.expiresAt === null ? null : (
                            <span className="text-muted-foreground text-xs">
                                until <Time value={access.expiresAt} />
                            </span>
                        )}
                    </span>
                )
            },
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
                description="Managed Postgres, MySQL, MariaDB, MongoDB and Redis. Each one is a real Swarm service with its own persistent volume and a one-shot connection reveal."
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
                <InlineAlert
                    tone="danger"
                    title="The list could not be refreshed"
                >
                    {errorMessage(query.error)}
                </InlineAlert>
            ) : null}

            {query.isError && query.data === undefined ? (
                <Panel title="Databases">
                    <ReadError
                        what="the managed databases"
                        onRetry={() => {
                            void query.refetch()
                        }}
                    />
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
                    loading={query.isLoading}
                    toolbar={toolbar}
                    empty={empty}
                    onRowClick={(database) => {
                        router.push(`/databases/${database.id}`)
                    }}
                    rowActions={(database) => [
                        {
                            label: 'Open database',
                            href: `/databases/${database.id}`,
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
                    router.push(`/databases/${database.id}`)
                }}
            />
        </PageFrame>
    )
}
