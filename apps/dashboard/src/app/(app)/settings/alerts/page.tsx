'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo } from 'react'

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
    SearchInput,
    SegmentedControl,
    StatusBadge,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useIncidents } from '@/domains/inbox/hooks'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

import { AlertControlPanel } from './_components/alert-control-panel'
import { IncidentSheet } from './_components/incident-sheet'
import {
    incidentSeverityMark,
    incidentSourceWords,
    incidentStateMark,
    matchesIncident,
    sortIncidents,
} from './_components/incident-view'
import { MaintenancePanel } from './_components/maintenance-panel'

const STATES = ['all', 'open', 'resolved'] as const
const SEVERITIES = ['all', 'blocking', 'action'] as const

const LIST = {
    state: param.oneOf(STATES, 'all'),
    severity: param.oneOf(SEVERITIES, 'all'),
    q: param.string(),
    sort: param.sort({ id: 'openedAt', direction: 'desc' }),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
    incident: param.string(),
}

/**
 * Alerts & incidents: the incident ledger the platform derives from its own alerts.
 *
 * The list, its filters and its page live in the URL. The contract has no free-text or sort
 * input, so search and ordering narrow the page the server returned; pagination is still the
 * server's `limit` / `offset`.
 */
export default function AlertsPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })

    const query = useIncidents({
        ...(state.state === 'all' ? {} : { state: state.state }),
        ...(state.severity === 'all' ? {} : { severity: state.severity }),
        limit: state.limit,
        offset: state.offset,
    })

    // The summary counts are totals from the contract, not counts of the page on screen.
    const blocking = useIncidents({
        state: 'open',
        severity: 'blocking',
        limit: 1,
        offset: 0,
    })
    const action = useIncidents({
        state: 'open',
        severity: 'action',
        limit: 1,
        offset: 0,
    })

    const data = query.data
    const retry = () => {
        void query.refetch()
        void blocking.refetch()
        void action.refetch()
    }
    const auditUnread = data?.notChecked.includes('audit') ?? false
    const unread = data ? incidentSourceWords(data.notChecked) : []
    const hasFilters =
        state.state !== 'all' ||
        state.severity !== 'all' ||
        state.q.trim() !== ''

    const rows = useMemo(() => {
        const page = (data?.items ?? []).filter((incident) =>
            matchesIncident(incident, state.q)
        )
        return sortIncidents(page, state.sort)
    }, [data?.items, state.q, state.sort])

    const openIncident = (incidentId: string) => {
        // Selecting a row is not a filter change: keep the reader on the same page.
        set({ incident: incidentId, offset: state.offset })
    }

    const closeIncident = () => {
        set({ incident: '', offset: state.offset })
    }

    const blockingTotal = blocking.data?.meta.total
    const actionTotal = action.data?.meta.total

    return (
        <PageFrame>
            <PageHeader
                title="Alerts & incidents"
                description="Incidents from the last 30 days: what opened, what it blocked, who is on it and whether recovery was observed."
                meta={
                    <span className="flex flex-wrap items-center gap-3">
                        {blockingTotal === undefined ? (
                            <span className="text-sm">
                                Blocking open:{' '}
                                {blocking.isError ? 'not checked' : '…'}
                            </span>
                        ) : (
                            <StatusBadge
                                tone="fault"
                                word={`${String(blockingTotal)} blocking open`}
                            />
                        )}
                        {actionTotal === undefined ? (
                            <span className="text-sm">
                                Needs action:{' '}
                                {action.isError ? 'not checked' : '…'}
                            </span>
                        ) : (
                            <StatusBadge
                                tone="idle"
                                word={`${String(actionTotal)} need action`}
                            />
                        )}
                    </span>
                }
                actions={
                    <Button
                        variant="secondary"
                        loading={
                            query.isFetching ||
                            blocking.isFetching ||
                            action.isFetching
                        }
                        onClick={retry}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />

            <p className="text-muted-foreground text-sm">
                An incident opens when the platform pages a notification
                channel. Rules decide which condition, target and severity
                reaches which channel; silences and maintenance windows stop a
                delivery without editing the rule itself. Delivery channels live
                under{' '}
                <AppLink
                    href="/settings/integrations/notifications"
                    className="text-foreground font-medium underline-offset-2 hover:underline"
                >
                    Settings → Integrations → Notifications
                </AppLink>
                .
            </p>

            <AlertControlPanel />

            <MaintenancePanel />

            {data && unread.length > 0 ? (
                <NotChecked sources={unread} onRetry={retry}>
                    {auditUnread
                        ? 'Acknowledgements and note counts could not be read, so those columns say “Not checked”.'
                        : undefined}
                </NotChecked>
            ) : null}

            <DataTable
                caption="Incidents from the last 30 days"
                rows={rows}
                getRowId={(row) => row.id}
                sort={state.sort}
                onSortChange={(sort) => {
                    set({ sort })
                }}
                columns={[
                    {
                        id: 'title',
                        header: 'Incident',
                        primary: true,
                        sortable: true,
                        cell: (row) => (
                            <span className="flex min-w-0 flex-col">
                                <button
                                    type="button"
                                    className="text-left font-medium hover:underline"
                                    onClick={() => {
                                        openIncident(row.id)
                                    }}
                                >
                                    {row.title}
                                </button>
                                <span className="text-muted-foreground font-mono text-xs break-all">
                                    {row.key}
                                </span>
                            </span>
                        ),
                    },
                    {
                        id: 'state',
                        header: 'State',
                        sortable: true,
                        cell: (row) => (
                            <StatusMark {...incidentStateMark(row.state)} />
                        ),
                    },
                    {
                        id: 'severity',
                        header: 'Severity',
                        sortable: true,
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
                        sortable: true,
                        hideBelow: 'md',
                        cell: (row) => <Time value={row.openedAt} />,
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search this page of incidents by title or resource"
                            placeholder="Search this page by title or resource"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={250}
                        />
                        <SegmentedControl
                            aria-label="Incident state"
                            value={state.state}
                            onValueChange={(next) => {
                                set({
                                    state: next as (typeof STATES)[number],
                                })
                            }}
                            options={[
                                { value: 'all', label: 'All' },
                                { value: 'open', label: 'Open' },
                                { value: 'resolved', label: 'Resolved' },
                            ]}
                        />
                        <SegmentedControl
                            aria-label="Incident severity"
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
                        {hasFilters ? (
                            <Button variant="quiet" size="sm" onClick={reset}>
                                Clear filters
                            </Button>
                        ) : null}
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the incidents" onRetry={retry} />
                    ) : undefined
                }
                empty={
                    data !== undefined && rows.length === 0 && hasFilters ? (
                        <EmptyState
                            title={
                                state.q.trim() === ''
                                    ? 'No incidents match these filters'
                                    : 'No incident on this page matches'
                            }
                            hint={
                                state.q.trim() === ''
                                    ? 'Change the filters to see the rest of the last 30 days.'
                                    : 'Search narrows the incidents loaded on this page; move to another page for older ones.'
                            }
                            action={
                                <Button variant="secondary" onClick={reset}>
                                    Clear filters
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No incidents in the last 30 days"
                            hint="An incident opens when a platform alert pages a notification channel for a failed release, a silent node or an edge fault."
                            action={
                                <Button asChild variant="secondary">
                                    <AppLink href="/settings/integrations/notifications">
                                        Add a notification channel
                                    </AppLink>
                                </Button>
                            }
                        />
                    )
                }
                onRowClick={(row) => {
                    openIncident(row.id)
                }}
                footer={
                    <Pagination
                        offset={clampOffset(
                            state.offset,
                            state.limit,
                            data?.meta.total
                        )}
                        limit={state.limit}
                        total={data?.meta.total}
                        count={data?.items.length}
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

            {state.incident === '' ? null : (
                <IncidentSheet
                    key={state.incident}
                    incidentId={state.incident}
                    onClose={closeIncident}
                />
            )}
        </PageFrame>
    )
}
