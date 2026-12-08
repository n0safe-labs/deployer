'use client'

import { RefreshCw } from 'lucide-react'

import {
    Button,
    clampOffset,
    DataTable,
    EmptyState,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    ReadError,
    SegmentedControl,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useIncidents } from '@/domains/inbox/hooks'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

import {
    incidentSeverityMark,
    incidentSourceWords,
    incidentStateMark,
} from '../_components/inbox-model'
import { InboxTabs } from '../_components/inbox-tabs'

const STATES = ['all', 'open', 'resolved'] as const
const SEVERITIES = ['all', 'blocking', 'action'] as const

const LIST = {
    state: param.oneOf(STATES, 'all'),
    severity: param.oneOf(SEVERITIES, 'all'),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
}

export default function IncidentsPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const offset = state.offset
    const query = useIncidents({
        ...(state.state === 'all'
            ? {}
            : {
                  state:
                      state.state === 'open'
                          ? ('open' as const)
                          : ('resolved' as const),
              }),
        ...(state.severity === 'all' ? {} : { severity: state.severity }),
        limit: state.limit,
        offset,
    })

    const data = query.data
    const retry = () => void query.refetch()
    const auditUnread = data?.notChecked.includes('audit') ?? false
    const unread = data ? incidentSourceWords(data.notChecked) : []
    const filtered = state.state !== 'all' || state.severity !== 'all'

    return (
        <PageFrame>
            <PageHeader
                title="Incidents"
                description="Each outage as one history: the alert, the releases and rollbacks around it, the notes your team added and whether it recovered."
                actions={
                    <Button
                        variant="secondary"
                        loading={query.isFetching}
                        onClick={retry}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />
            <InboxTabs />

            {data && unread.length > 0 ? (
                <NotChecked sources={unread} onRetry={retry}>
                    {auditUnread
                        ? 'Acknowledgements and note counts could not be read, so those columns say “Not checked”.'
                        : undefined}
                </NotChecked>
            ) : null}

            <DataTable
                caption="Incidents from the last 30 days"
                rows={data?.items ?? []}
                getRowId={(row) => row.id}
                columns={[
                    {
                        id: 'title',
                        header: 'Incident',
                        primary: true,
                        cell: (row) => (
                            <AppLink
                                href={`/inbox/incidents/${encodeURIComponent(row.id)}`}
                                className="font-medium hover:underline"
                            >
                                {row.title}
                            </AppLink>
                        ),
                    },
                    {
                        id: 'state',
                        header: 'State',
                        cell: (row) => (
                            <StatusMark {...incidentStateMark(row.state)} />
                        ),
                    },
                    {
                        id: 'severity',
                        header: 'Severity',
                        hideBelow: 'sm',
                        cell: (row) => (
                            <StatusMark
                                {...incidentSeverityMark(row.severity)}
                            />
                        ),
                    },
                    {
                        id: 'ack',
                        header: 'Acknowledged',
                        hideBelow: 'lg',
                        cell: (row) =>
                            auditUnread ? (
                                <span className="text-muted-foreground">
                                    Not checked
                                </span>
                            ) : row.acknowledgedAt === null ? (
                                <span className="text-muted-foreground">
                                    Not yet
                                </span>
                            ) : (
                                <Time value={row.acknowledgedAt} />
                            ),
                    },
                    {
                        id: 'notes',
                        header: 'Notes',
                        align: 'end',
                        hideBelow: 'lg',
                        cell: (row) =>
                            row.noteCount === null ? (
                                <span className="text-muted-foreground">
                                    Not checked
                                </span>
                            ) : (
                                String(row.noteCount)
                            ),
                    },
                    {
                        id: 'openedAt',
                        header: 'Opened',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (row) => <Time value={row.openedAt} />,
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SegmentedControl
                            aria-label="State"
                            value={state.state}
                            onValueChange={(next) => {
                                set({ state: next as (typeof STATES)[number] })
                            }}
                            options={[
                                { value: 'all', label: 'All' },
                                { value: 'open', label: 'Open' },
                                { value: 'resolved', label: 'Closed' },
                            ]}
                        />
                        <SegmentedControl
                            aria-label="Severity"
                            value={state.severity}
                            onValueChange={(next) => {
                                set({
                                    severity:
                                        next as (typeof SEVERITIES)[number],
                                })
                            }}
                            options={[
                                { value: 'all', label: 'Any severity' },
                                { value: 'blocking', label: 'Blocking' },
                                { value: 'action', label: 'Needs action' },
                            ]}
                        />
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the incidents" onRetry={retry} />
                    ) : undefined
                }
                empty={
                    filtered ? (
                        <EmptyState
                            title="No incidents match"
                            hint="Change the filters to see the rest of the last 30 days."
                            action={
                                <Button onClick={reset}>Clear filters</Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No incidents in the last 30 days"
                            hint="An incident opens when a notification channel pages for a failed release, a silent node or an edge fault. Add a channel so alerts can reach you."
                            action={
                                <Button asChild variant="secondary">
                                    <AppLink href="/settings/integrations">
                                        Add a notification channel
                                    </AppLink>
                                </Button>
                            }
                        />
                    )
                }
                footer={
                    <Pagination
                        offset={clampOffset(
                            offset,
                            state.limit,
                            data?.meta.total
                        )}
                        limit={state.limit}
                        total={data?.meta.total}
                        count={data?.items.length}
                        disabled={query.isFetching}
                        onOffsetChange={(next) => {
                            set({ offset: next })
                        }}
                        onLimitChange={(limit) => {
                            set({ limit, offset: 0 })
                        }}
                    />
                }
            />
        </PageFrame>
    )
}
