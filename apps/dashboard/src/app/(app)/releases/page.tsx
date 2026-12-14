'use client'

import { RefreshCw } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'

import type { ReleaseRow } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    clampOffset,
    ConfirmDialog,
    DataTable,
    DeploymentStatusMark,
    Duration,
    EmptyState,
    Field,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    ReadError,
    SearchInput,
    Select,
    Textarea,
    Time,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { ApprovalsPanel } from '@/domains/releases/components/approvals-panel'
import { ReleasesTabs } from '@/domains/releases/components/releases-tabs'
import {
    useCancelRelease,
    useReleases,
    useRetryRelease,
} from '@/domains/releases/hooks'
import {
    ENVIRONMENT_OPTIONS,
    ledgerInput,
    releaseFailure,
    releaseSourceFacts,
    releaseTitle,
    releaseWhere,
    STATUS_OPTIONS,
    STATUS_VALUES,
} from '@/domains/releases/models'
import { savedViewAllowedFilterKeys } from '@deployer/bff-contracts/modules/saved-views'

import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import { serialiseFilters } from '@/domains/saved-views/models'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Groups, ReleasesReleaseId } from '@/routes'
import { usePush } from '@/routes/hooks'

import { NewReleaseSheet } from './_components/new-release-sheet'

const LIST = {
    q: param.string(),
    status: param.oneOf(STATUS_VALUES, 'all'),
    env: param.string('all'),
    service: param.string(),
    /** The Board links here with `?run=<id>`; the page forwards to that release. */
    run: param.string(),
    sort: param.sort({ id: 'createdAt', direction: 'desc' }),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
}

function savedString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

/** A stored `sort` filter (`<id>:<direction>`) back to the list's sort state. */
function parseSavedSort(value: unknown) {
    const fallback = { id: 'createdAt', direction: 'desc' as const }
    if (typeof value !== 'string') return fallback
    const at = value.lastIndexOf(':')
    if (at <= 0) return fallback
    const id = value.slice(0, at)
    const direction = value.slice(at + 1)
    return id === 'createdAt' || id === 'status'
        ? {
              id,
              direction:
                  direction === 'desc' ? ('desc' as const) : ('asc' as const),
          }
        : fallback
}

export default function ReleasesPage() {
    const router = useRouter()
    const pushRelease = usePush(ReleasesReleaseId)
    const [starting, setStarting] = useState(false)
    const { state, set } = useUrlState(LIST, { resetKeys: ['offset'] })
    // Clearing the filters keeps the sort, the page size and the search box semantics the list
    // contract promises; the old `reset()` dropped all of them as a side effect.
    const clearFilters = () => {
        set({ q: '', status: 'all', env: 'all', service: '', offset: 0 })
    }

    // `/releases?run=<id>` is the link the Board and the inbox use: open that release.
    useEffect(() => {
        if (state.run !== '') {
            router.replace(ReleasesReleaseId({ releaseId: state.run }))
        }
    }, [state.run, router])

    const query = useReleases(ledgerInput(state))
    const data = query.data
    const retry = () => void query.refetch()

    // A page past the end (rows were removed) goes back to the last page that exists.
    useEffect(() => {
        if (data?.items.length === 0 && data.total > 0 && state.offset > 0) {
            set({ offset: clampOffset(state.offset, state.limit, data.total) })
        }
    }, [data, state.offset, state.limit, set])

    const [cancelTarget, setCancelTarget] = useState<ReleaseRow | null>(null)
    const [reason, setReason] = useState('')
    const cancel = useCancelRelease({
        onDone: () => {
            setCancelTarget(null)
            setReason('')
        },
    })
    const retryRelease = useRetryRelease({
        onStarted: (id) => {
            pushRelease({ releaseId: id })
        },
    })

    const filtered =
        state.q !== '' ||
        state.status !== 'all' ||
        state.env !== 'all' ||
        state.service !== ''

    // What stopped the rows from being read at all, in the operator's words; null when they were.
    const rowSource =
        data === undefined
            ? null
            : data.notChecked.includes('releases')
              ? 'deployments'
              : data.items.length === 0 && data.notChecked.includes('services')
                ? 'service names, so the search could not run'
                : null
    const rowsUnread = rowSource !== null
    const unreadNames: string[] =
        data === undefined || rowsUnread
            ? []
            : [
                  ...(data.notChecked.includes('services')
                      ? ['service names']
                      : []),
                  ...(data.notChecked.includes('projects')
                      ? ['project names']
                      : []),
              ]

    const columns: DataTableColumn<ReleaseRow>[] = [
        {
            id: 'release',
            header: 'Deployment',
            primary: true,
            cell: (row) => (
                <div className="min-w-0">
                    <AppLink
                        href={ReleasesReleaseId({ releaseId: row.id })}
                        className="font-medium hover:underline"
                    >
                        {row.serviceName ?? row.name}
                    </AppLink>
                    {row.projectName === null ? null : (
                        <p className="text-muted-foreground truncate text-xs">
                            {row.projectName}
                        </p>
                    )}
                </div>
            ),
        },
        {
            id: 'environment',
            header: 'Environment',
            hideBelow: 'sm',
            cell: (row) => (
                <span className="capitalize">{row.environment}</span>
            ),
        },
        {
            id: 'status',
            header: 'Status',
            sortable: true,
            cell: (row) => {
                const failure = releaseFailure(row)
                return (
                    <div className="min-w-0">
                        <DeploymentStatusMark status={row.status} />
                        {failure === null ? null : (
                            <p
                                className="text-muted-foreground mt-0.5 line-clamp-2 max-w-64 text-xs"
                                title={failure}
                            >
                                {failure}
                            </p>
                        )}
                    </div>
                )
            },
        },
        {
            // Not every release has a branch: an image has a tag and a digest, an
            // upload has a file name. The cell renders what THIS release carries.
            id: 'source',
            header: 'What',
            hideBelow: 'md',
            cell: (row) => {
                const facts = releaseSourceFacts(row)
                return (
                    <div className="min-w-0">
                        <p
                            className="truncate font-mono text-xs"
                            title={facts.primary}
                        >
                            {facts.primary}
                        </p>
                        {facts.secondary === null ? null : (
                            <p className="text-muted-foreground truncate text-xs">
                                {facts.secondary}
                            </p>
                        )}
                    </div>
                )
            },
        },
        {
            id: 'where',
            header: 'Where',
            hideBelow: 'lg',
            cell: (row) => {
                const host = releaseWhere(row)
                if (host === null)
                    return <span className="text-muted-foreground">—</span>
                return (
                    <a
                        href={row.domainUrl ?? '#'}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-xs hover:underline"
                    >
                        {host}
                    </a>
                )
            },
        },
        {
            id: 'duration',
            header: 'Took',
            align: 'end',
            hideBelow: 'lg',
            cell: (row) =>
                row.durationMs === null ? (
                    <span className="text-muted-foreground">
                        {row.inFlight ? 'Running' : '—'}
                    </span>
                ) : (
                    <Duration ms={row.durationMs} />
                ),
        },
        {
            id: 'createdAt',
            header: 'Started',
            align: 'end',
            sortable: true,
            cell: (row) => <Time value={row.createdAt} />,
        },
    ]

    const rowActions = (row: ReleaseRow): ActionMenuItem[] => [
        {
            label: 'Open deployment',
            href: ReleasesReleaseId({ releaseId: row.id }),
        },
        ...(row.canRetry
            ? [
                  {
                      label: 'Retry deployment',
                      onSelect: () => {
                          retryRelease.mutate({ id: row.id })
                      },
                  },
              ]
            : []),
        ...(row.canCancel
            ? [
                  {
                      label: 'Cancel deployment',
                      tone: 'danger' as const,
                      separatorBefore: true,
                      onSelect: () => {
                          setCancelTarget(row)
                      },
                  },
              ]
            : []),
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Deployments"
                description="Every attempt to put a service into an environment, newest first."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={retry}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setStarting(true)
                            }}
                        >
                            New deployment
                        </Button>
                    </>
                }
            />
            <ReleasesTabs />
            <ApprovalsPanel />

            {unreadNames.length > 0 ? (
                <NotChecked sources={unreadNames} onRetry={retry} />
            ) : null}

            <DataTable
                caption="Deployments"
                rows={data?.items ?? []}
                getRowId={(row) => row.id}
                columns={columns}
                sort={state.sort}
                onSortChange={(sort) => {
                    set({ sort })
                }}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search deployments by service name"
                            placeholder="Search by service name"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={250}
                        />
                        <Select
                            aria-label="Status"
                            className="w-48"
                            value={state.status}
                            onValueChange={(status) => {
                                set({
                                    status: status as (typeof STATUS_VALUES)[number],
                                })
                            }}
                            options={STATUS_OPTIONS}
                        />
                        <Select
                            aria-label="Environment"
                            className="w-48"
                            value={state.env}
                            onValueChange={(env) => {
                                set({ env })
                            }}
                            options={
                                ENVIRONMENT_OPTIONS.some(
                                    (o) => o.value === state.env
                                )
                                    ? ENVIRONMENT_OPTIONS
                                    : [
                                          ...ENVIRONMENT_OPTIONS,
                                          {
                                              value: state.env,
                                              label: state.env,
                                          },
                                      ]
                            }
                        />
                        {state.service === '' ? null : (
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                    set({ service: '' })
                                }}
                            >
                                {`Service ${data?.service?.name ?? state.service.slice(0, 8)}, show all`}
                            </Button>
                        )}
                        <SavedViewControls
                            screen="releases"
                            currentFilters={serialiseFilters(
                                savedViewAllowedFilterKeys.releases,
                                {
                                    q: state.q,
                                    status: state.status,
                                    env: state.env,
                                    service: state.service,
                                    sort:
                                        state.sort === null
                                            ? null
                                            : `${state.sort.id}:${state.sort.direction}`,
                                }
                            )}
                            filtersActive={filtered}
                            onApply={(view) => {
                                const filters = view.filters
                                const status = savedString(filters.status)
                                const env = savedString(filters.env)
                                set({
                                    q: savedString(filters.q),
                                    status: (
                                        STATUS_VALUES as readonly string[]
                                    ).includes(status)
                                        ? (status as (typeof STATUS_VALUES)[number])
                                        : 'all',
                                    env: env === '' ? 'all' : env,
                                    service: savedString(filters.service),
                                    sort: parseSavedSort(filters.sort),
                                    offset: 0,
                                })
                            }}
                        />
                        {data !== undefined && !rowsUnread ? (
                            <Badge>{`${String(data.total)} ${data.total === 1 ? 'deployment' : 'deployments'}`}</Badge>
                        ) : null}
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the deployments" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    rowSource === null ? undefined : (
                        <NotChecked sources={[rowSource]} onRetry={retry} />
                    )
                }
                empty={
                    filtered ? (
                        <EmptyState
                            title="No deployments match"
                            hint="Change the filters, or clear them to see every deployment."
                            action={
                                <Button onClick={clearFilters}>
                                    Clear filters
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No deployments yet"
                            hint="A deployment appears here when you deploy a service. Open a project to ship its first one."
                            action={
                                <Button asChild variant="primary">
                                    <AppLink href={Groups()}>
                                        Open groups
                                    </AppLink>
                                </Button>
                            }
                        />
                    )
                }
                rowActions={rowActions}
                rowActionsLabel={(row) =>
                    `Actions for ${row.serviceName ?? row.name}`
                }
                link={AppLink}
                footer={
                    <Pagination
                        offset={state.offset}
                        limit={state.limit}
                        {...(data === undefined || rowsUnread
                            ? {}
                            : { total: data.total })}
                        count={data?.items.length ?? 0}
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
                open={cancelTarget !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setCancelTarget(null)
                        setReason('')
                    }
                }}
                title={
                    cancelTarget === null
                        ? 'Cancel deployment?'
                        : `Cancel the deployment of ${releaseTitle(cancelTarget)}?`
                }
                consequence="The deployment stops where it is and is recorded as cancelled. A build or rollout already under way is interrupted."
                confirmLabel="Cancel deployment"
                onConfirm={() =>
                    cancelTarget === null
                        ? undefined
                        : cancel.mutateAsync({
                              id: cancelTarget.id,
                              ...(reason.trim() === ''
                                  ? {}
                                  : { reason: reason.trim() }),
                          })
                }
                pending={cancel.pending}
            >
                <Field
                    label="Reason"
                    optional
                    hint="Stored with the cancellation, so the record says why it stopped."
                >
                    <Textarea
                        rows={3}
                        value={reason}
                        onChange={(event) => {
                            setReason(event.target.value)
                        }}
                    />
                </Field>
            </ConfirmDialog>
            <NewReleaseSheet open={starting} onOpenChange={setStarting} />
        </PageFrame>
    )
}
