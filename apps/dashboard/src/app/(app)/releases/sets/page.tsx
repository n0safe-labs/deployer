'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type { ReleaseSetSummary } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    MonoId,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    ReadError,
    Select,
    StatusMark,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { ReleasesTabs } from '@/domains/releases/components/releases-tabs'
import { ENVIRONMENT_OPTIONS } from '@/domains/releases/models'
import { useReleaseSets } from '@/domains/releases/hooks/release-set-hooks'
import {
    releaseSetListInput,
    releaseSetStatusLabel,
    releaseSetStatusTone,
    releaseSetUnread,
} from '@/domains/releases/models/release-set-models'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { ReleasesSetsReleaseSetId } from '@/routes'

import { StartReleaseSetSheet } from './_components/start-release-set-sheet'

const LIST = {
    env: param.string('all'),
    /** Narrows the list to sets that include one service; a link can set it. */
    service: param.string(),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
}

export default function ReleaseSetsPage() {
    const [starting, setStarting] = useState(false)
    const { state, set } = useUrlState(LIST, { resetKeys: ['offset'] })
    const query = useReleaseSets(releaseSetListInput(state))
    const data = query.data
    const retry = () => void query.refetch()

    const clearFilters = () => {
        set({ env: 'all', service: '', offset: 0 })
    }

    const filtered = state.env !== 'all' || state.service !== ''
    const runtimeUnread = data?.notChecked.includes('runtime') ?? false
    // The runtime's block replaces the rows inside the table; the banner above names the
    // other sources, so no source is reported twice.
    const unread =
        data === undefined
            ? []
            : releaseSetUnread(
                  data.notChecked.filter((source) => source !== 'runtime')
              )

    const columns: DataTableColumn<ReleaseSetSummary>[] = [
        {
            id: 'set',
            header: 'Release set',
            primary: true,
            cell: (row) => (
                <div className="min-w-0">
                    <AppLink
                        href={ReleasesSetsReleaseSetId({
                            releaseSetId: row.id,
                        })}
                        className="font-medium hover:underline"
                    >
                        {`Release set ${row.id.slice(0, 8)}`}
                    </AppLink>
                    <p className="text-muted-foreground flex items-center gap-1 text-xs">
                        <span>Project</span>
                        <MonoId
                            value={row.projectId}
                            short
                            label="project id"
                        />
                    </p>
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
            cell: (row) => (
                <StatusMark
                    tone={releaseSetStatusTone(row.status)}
                    word={releaseSetStatusLabel(row.status)}
                />
            ),
        },
        {
            id: 'services',
            header: 'Services',
            align: 'end',
            cell: (row) => (
                <span className="tabular-nums">{row.serviceCount}</span>
            ),
        },
        {
            id: 'createdAt',
            header: 'Started',
            align: 'end',
            hideBelow: 'md',
            cell: (row) => <Time value={row.createdAt} />,
        },
        {
            id: 'finishedAt',
            header: 'Finished',
            align: 'end',
            hideBelow: 'md',
            cell: (row) =>
                row.finishedAt === null ? (
                    <span className="text-muted-foreground">In progress</span>
                ) : (
                    <Time value={row.finishedAt} />
                ),
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Release sets"
                description="Several services released together into one environment, one wave at a time."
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
                            New release set
                        </Button>
                    </>
                }
            />
            <ReleasesTabs />

            {unread.length > 0 ? (
                <NotChecked sources={unread} onRetry={retry} />
            ) : null}

            <DataTable
                caption="Release sets"
                rows={data?.items ?? []}
                getRowId={(row) => row.id}
                columns={columns}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <Select
                            aria-label="Environment"
                            className="w-48"
                            value={state.env}
                            onValueChange={(env) => {
                                set({ env })
                            }}
                            options={
                                ENVIRONMENT_OPTIONS.some(
                                    (option) => option.value === state.env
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
                                Show every service
                            </Button>
                        )}
                        {data !== undefined && !runtimeUnread ? (
                            <Badge>{`${String(data.items.length)} shown`}</Badge>
                        ) : null}
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the release sets" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    runtimeUnread ? (
                        <NotChecked
                            sources={['the deployment runtime']}
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    runtimeUnread ? undefined : filtered ? (
                        <EmptyState
                            title="No release sets match"
                            hint="Change the filter, or clear it to see every release set."
                            action={
                                <Button onClick={clearFilters}>
                                    Clear filters
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No release sets yet"
                            hint="A release set deploys several services into one environment, one wave at a time."
                            action={
                                <Button
                                    variant="primary"
                                    onClick={() => {
                                        setStarting(true)
                                    }}
                                >
                                    New release set
                                </Button>
                            }
                        />
                    )
                }
                footer={
                    <Pagination
                        offset={state.offset}
                        limit={state.limit}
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

            <StartReleaseSetSheet open={starting} onOpenChange={setStarting} />
        </PageFrame>
    )
}
