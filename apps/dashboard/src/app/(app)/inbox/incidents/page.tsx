'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo } from 'react'

import {
    Button,
    clampOffset,
    DataTable,
    EmptyState,
    InlineAlert,
    MonoId,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    ReadError,
    SegmentedControl,
    Select,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useIncidents, useServiceCatalog } from '@/domains/inbox/hooks'
import { savedViewAllowedFilterKeys } from '@deployer/bff-contracts/modules/saved-views'

import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import { serialiseFilters } from '@/domains/saved-views/models'
import { AppLink } from '@/lib/nav/app-link'
import { isNotFound } from '@/lib/orpc'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import {
    InboxIncidentsIncidentId,
    SettingsIntegrationsNotifications,
} from '@/routes'

import {
    incidentSeverityMark,
    incidentSourceWords,
    incidentStateMark,
} from '../_components/inbox-model'
import { InboxTabs } from '../_components/inbox-tabs'

import { isForbiddenError } from './_components/incident-errors'
import {
    INCIDENT_WINDOW_LABELS,
    INCIDENT_WINDOWS,
    incidentListQuery,
    incidentSortQuery,
    type IncidentWindow,
} from './_components/incident-list-query'

const STATES = ['all', 'open', 'resolved'] as const
const SEVERITIES = ['all', 'blocking', 'action'] as const

const LIST = {
    state: param.oneOf(STATES, 'all'),
    severity: param.oneOf(SEVERITIES, 'all'),
    service: param.string(),
    window: param.oneOf(INCIDENT_WINDOWS, '30d'),
    sort: param.sort({ id: 'openedAt', direction: 'desc' }),
    offset: param.int(0, { min: 0 }),
    limit: param.int(20, { min: 1, max: 100 }),
}

function savedString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

export default function IncidentsPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const offset = state.offset
    // The window start is derived from the clock: memoize it so a re-render does not
    // mint a new query key (and a new request) every few milliseconds.
    const filters = useMemo(
        () => ({
            ...incidentListQuery({
                state: state.state,
                severity: state.severity,
                service: state.service,
                window: state.window,
            }),
            ...incidentSortQuery(state.sort),
        }),
        [
            state.state,
            state.severity,
            state.service,
            state.window,
            state.sort?.id,
            state.sort?.direction,
        ]
    )
    const query = useIncidents({
        ...filters,
        limit: state.limit,
        offset,
    })
    const services = useServiceCatalog()

    const data = query.data
    const retry = () => void query.refetch()
    const auditUnread = data?.notChecked.includes('audit') ?? false
    const unread = data ? incidentSourceWords(data.notChecked) : []
    const filtered =
        state.state !== 'all' ||
        state.severity !== 'all' ||
        state.service !== '' ||
        state.window !== '30d'
    const windowLabel = INCIDENT_WINDOW_LABELS[state.window]

    const serviceOptions = [
        { value: 'all', label: 'All services' },
        ...[...(services.data?.items ?? [])]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((service) => ({
                value: service.id,
                label: service.name,
            })),
    ]

    if (isForbiddenError(query.error) && data === undefined) {
        return (
            <PageFrame>
                <PageHeader
                    title="Incidents"
                    description="Each outage as one history: the alert, the releases and rollbacks around it, the notes your team added and whether it recovered."
                />
                <InlineAlert
                    tone="danger"
                    title="You cannot read the incident ledger"
                >
                    Incidents are platform-wide, so they need an operations
                    role. Ask an administrator for access, or open the inbox.
                </InlineAlert>
            </PageFrame>
        )
    }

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

            {services.isError ? (
                <NotChecked
                    sources={['service names']}
                    onRetry={() => {
                        void services.refetch()
                    }}
                >
                    The service picker only offers “All services” until the
                    catalog answers.
                </NotChecked>
            ) : null}

            {data?.truncated ? (
                <InlineAlert tone="warn" title="Showing the newest 2,000 rows">
                    The ledger read hit its row cap, so older incidents in this
                    window are not listed. Narrow the time window or pick one
                    service to see the rest.
                </InlineAlert>
            ) : null}

            {data && unread.length > 0 ? (
                <NotChecked sources={unread} onRetry={retry}>
                    {auditUnread
                        ? 'Acknowledgements, who acknowledged and note counts could not be read, so those columns say “Not checked”.'
                        : undefined}
                </NotChecked>
            ) : null}

            <DataTable
                caption="Incident ledger"
                rows={data?.items ?? []}
                getRowId={(row) => row.id}
                columns={[
                    {
                        id: 'title',
                        header: 'Incident',
                        primary: true,
                        cell: (row) => (
                            <AppLink
                                href={InboxIncidentsIncidentId({
                                    incidentId: row.id,
                                })}
                                className="font-medium hover:underline"
                            >
                                {row.title}
                            </AppLink>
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
                        id: 'owner',
                        header: 'Acknowledged by',
                        hideBelow: 'lg',
                        cell: (row) =>
                            auditUnread ? (
                                <span className="text-muted-foreground">
                                    Not checked
                                </span>
                            ) : row.ownerId === null ? (
                                <span className="text-muted-foreground">
                                    Nobody yet
                                </span>
                            ) : (
                                <MonoId value={row.ownerId} short />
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
                        sortable: true,
                        align: 'end',
                        hideBelow: 'md',
                        cell: (row) => <Time value={row.openedAt} />,
                    },
                ]}
                sort={state.sort}
                onSortChange={(sort) => {
                    set({ sort })
                }}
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
                        <Select
                            aria-label="Service"
                            value={state.service === '' ? 'all' : state.service}
                            onValueChange={(next) => {
                                set({ service: next === 'all' ? '' : next })
                            }}
                            options={serviceOptions}
                            disabled={services.isPending}
                        />
                        <Select
                            aria-label="Time window"
                            value={state.window}
                            onValueChange={(next) => {
                                set({ window: next as IncidentWindow })
                            }}
                            options={INCIDENT_WINDOWS.map((window) => ({
                                value: window,
                                label: INCIDENT_WINDOW_LABELS[window],
                            }))}
                        />
                        <SavedViewControls
                            screen="incidents"
                            currentFilters={serialiseFilters(
                                savedViewAllowedFilterKeys.incidents,
                                {
                                    state: state.state,
                                    severity: state.severity,
                                    service: state.service,
                                    window: state.window,
                                }
                            )}
                            filtersActive={filtered}
                            onApply={(view) => {
                                const filters = view.filters
                                const nextState = savedString(filters.state)
                                const nextSeverity = savedString(
                                    filters.severity
                                )
                                const nextWindow = savedString(filters.window)
                                set({
                                    state: (
                                        STATES as readonly string[]
                                    ).includes(nextState)
                                        ? (nextState as (typeof STATES)[number])
                                        : 'all',
                                    severity: (
                                        SEVERITIES as readonly string[]
                                    ).includes(nextSeverity)
                                        ? (nextSeverity as (typeof SEVERITIES)[number])
                                        : 'all',
                                    service: savedString(filters.service),
                                    window: (
                                        INCIDENT_WINDOWS as readonly string[]
                                    ).includes(nextWindow)
                                        ? (nextWindow as IncidentWindow)
                                        : '30d',
                                    offset: 0,
                                })
                            }}
                        />
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        isNotFound(query.error) ? (
                            <InlineAlert
                                tone="danger"
                                title="The incident ledger could not be found"
                            >
                                The API answered that this ledger does not
                                exist. Reload the page from the inbox.
                            </InlineAlert>
                        ) : (
                            <ReadError what="the incidents" onRetry={retry} />
                        )
                    ) : undefined
                }
                empty={
                    filtered ? (
                        <EmptyState
                            title="No incidents match"
                            hint="Change the filters or widen the window to see the rest of the ledger."
                            action={
                                <Button onClick={reset}>Clear filters</Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title={`No incidents in ${
                                state.window === 'all'
                                    ? 'retained history'
                                    : `the ${windowLabel.toLowerCase()}`
                            }`}
                            hint="An incident opens when a notification channel pages for a failed release, a silent node or an edge fault. Add a channel so alerts can reach you."
                            action={
                                <Button asChild variant="secondary">
                                    <AppLink
                                        href={SettingsIntegrationsNotifications()}
                                    >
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
