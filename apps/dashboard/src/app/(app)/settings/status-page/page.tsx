'use client'

import type { InboxIncident } from '@deployer/bff-contracts'
import {
    Button,
    DataTable,
    EmptyState,
    MonoId,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
    Select,
    Skeleton,
    StatusBadge,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { incidentSeverityMark } from '@/app/(app)/inbox/_components/inbox-model'
import { useIncidents } from '@/domains/inbox/hooks'
import { useStatusServiceReads } from '@/domains/status-page/hooks'
import {
    buildStatusServiceRows,
    deriveOverallVerdict,
    filterStatusServices,
    SERVICE_FILTERS,
    sortStatusServices,
    type ServiceFilter,
    type StatusServiceRow,
    type StatusServiceState,
} from '@/domains/status-page/model'
import { pathOfGroup } from '@/domains/tree/path'
import { AppLink } from '@/lib/app-link'
import { serviceTypeLabel } from '@/lib/service-labels'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

import { ChecksPanel } from './_components/checks-panel'
import { PublishingPanel } from './_components/publishing-panel'

const SERVICES = {
    q: param.string(),
    group: param.string(),
    state: param.oneOf(SERVICE_FILTERS, 'all'),
    sort: param.sort({ id: 'name', direction: 'asc' }),
}

const ALL = 'all'

const STATE_LABEL: Record<ServiceFilter, string> = {
    all: 'All',
    active: 'Active',
    paused: 'Paused',
    incident: 'Open incident',
}

function incidentHref(incidentId: string): string {
    return `/inbox/incidents/${encodeURIComponent(incidentId)}`
}

function countServices(count: number): string {
    return `${String(count)} ${count === 1 ? 'service' : 'services'}`
}

function ServiceStateMark({ state }: { state: StatusServiceState }) {
    switch (state) {
        case 'active':
            return <StatusMark tone="live" word="Active" />
        case 'paused':
            return <StatusMark tone="idle" word="Paused" />
        case 'draft':
            return <StatusMark tone="idle" word="Draft" />
        case 'unread':
            return <StatusMark tone="idle" word="Not checked" />
    }
}

function IncidentMarker({ row }: { row: StatusServiceRow }) {
    const incident = row.openIncident
    if (incident === null) {
        return <span className="text-muted-foreground">None</span>
    }
    return (
        <span className="inline-flex items-center gap-2">
            <AppLink
                href={incidentHref(incident.id)}
                className="hover:underline"
            >
                <StatusMark {...incidentSeverityMark(incident.severity)} />
            </AppLink>
            {row.openIncidentCount > 1 ? (
                <span className="text-muted-foreground text-xs">
                    +{row.openIncidentCount - 1}
                </span>
            ) : null}
        </span>
    )
}

function serviceNameOf(
    incident: InboxIncident,
    names: ReadonlyMap<string, string>
) {
    const name =
        incident.serviceId === null ? undefined : names.get(incident.serviceId)
    return name ?? <MonoId value={incident.key} short label="resource key" />
}

/**
 * Status page: publish the public page and preview exactly what it will show.
 *
 * The publishing panel writes the root group's real `statusPage.*` settings; the preview
 * derives every service and incident from the live tree and the real incident ledger. The
 * public page (`/status/<slug>`) reads the same settings through the BFF's anonymous
 * procedure, so the preview and the published answer cannot disagree about what "operational"
 * means.
 */
export default function StatusPagePreview() {
    const reads = useStatusServiceReads()
    const openQuery = useIncidents({ state: 'open', limit: 100, offset: 0 })
    const resolvedQuery = useIncidents({
        state: 'resolved',
        limit: 10,
        offset: 0,
    })
    const { state: filters, set, reset } = useUrlState(SERVICES)

    const openData = openQuery.data
    const resolvedData = resolvedQuery.data
    const openIncidents = openData?.items ?? []
    const openTotal = openData?.meta.total ?? null
    const ackUnread = openData?.notChecked.includes('audit') ?? false
    const resolvedRows = [...(resolvedData?.items ?? [])].sort((a, b) =>
        (b.closedAt ?? '').localeCompare(a.closedAt ?? '')
    )
    const serviceNames = new Map(
        reads.tree.services.map((service) => [service.id, service.name])
    )

    const rows = buildStatusServiceRows(
        reads.tree,
        reads.activeById,
        openIncidents
    )
    const groupPath =
        filters.group === '' ? '' : pathOfGroup(reads.tree, filters.group)
    const filteredRows = filterStatusServices(rows, {
        q: filters.q,
        state: filters.state,
        groupPath,
    })
    const shownRows = sortStatusServices(filteredRows, filters.sort)
    const filtersActive =
        filters.q.trim() !== '' ||
        filters.state !== 'all' ||
        (filters.group !== '' && groupPath !== '')

    const serviceStateUnread = reads.unreadIds.size
    const verdict = deriveOverallVerdict({
        services: rows,
        openIncidents,
        openTotal,
        treeUnread: reads.treeError && reads.tree.services.length === 0,
    })
    const verdictPending = reads.pending || openQuery.isPending

    const openFailed = openQuery.isError && openData === undefined
    const resolvedFailed = resolvedQuery.isError && resolvedData === undefined
    const bothIncidentReadsFailed = openFailed && resolvedFailed
    const retryIncidents = () => {
        void openQuery.refetch()
        void resolvedQuery.refetch()
    }

    const groupOptions = reads.tree.groups
        .map((group) => ({
            value: group.id,
            label: pathOfGroup(reads.tree, group.id) || group.name,
        }))
        .sort((a, b) => a.label.localeCompare(b.label))

    const serviceNotes: string[] = []
    const serviceRetryable =
        reads.treeError || serviceStateUnread > 0 || openQuery.isError
    if (reads.treeError && reads.tree.services.length > 0) {
        serviceNotes.push(
            'The tree did not answer on the last read; these rows are from the last tree it returned.'
        )
    }
    if (serviceStateUnread > 0) {
        serviceNotes.push(
            `Active state could not be read for ${countServices(serviceStateUnread)}.`
        )
    }
    if (openFailed) {
        serviceNotes.push(
            'Open-incident markers could not be read; “None” here does not mean no incident.'
        )
    } else if (openQuery.isError) {
        serviceNotes.push(
            'The incident ledger did not answer on the last read; markers are from the last successful read.'
        )
    }
    if (openData !== undefined && openData.meta.total > openData.items.length) {
        serviceNotes.push(
            `Open-incident markers read only the first ${String(openData.items.length)} of ${String(openData.meta.total)} open incidents.`
        )
    }

    const openMeta =
        openData === undefined
            ? undefined
            : openData.meta.total > openData.items.length
              ? `Showing ${String(openData.items.length)} of ${String(openData.meta.total)}`
              : `${String(openData.meta.total)} open`
    const resolvedMeta =
        resolvedData === undefined
            ? undefined
            : resolvedData.meta.total > resolvedData.items.length
              ? `Showing ${String(resolvedData.items.length)} of ${String(resolvedData.meta.total)}`
              : `${String(resolvedData.meta.total)} in 30 days`

    return (
        <PageFrame>
            <PageHeader
                title="Status page"
                description="Publish a public page built from your real services and the incident ledger, and preview what a visitor sees."
                meta={<StatusMark tone="idle" word="Live preview" />}
            />

            <PublishingPanel />

            <ChecksPanel
                services={reads.tree.services
                    .filter((service) => service.projectId !== null)
                    .map((service) => ({
                        id: service.id,
                        name: service.name,
                    }))}
            />

            <Panel
                title="Overall"
                description="The verdict the published page leads with."
            >
                {verdictPending ? (
                    <div className="p-4">
                        <Skeleton className="h-16 w-full" />
                    </div>
                ) : (
                    <div className="space-y-3 p-4">
                        <StatusBadge tone={verdict.tone} word={verdict.word} />
                        <p>{verdict.summary}</p>
                        {openQuery.isError ? (
                            <p className="text-muted-foreground text-sm">
                                The incident ledger did not answer on the last
                                read.
                                {openData === undefined
                                    ? ' The verdict does not include it.'
                                    : ' This verdict uses the last successful read.'}
                            </p>
                        ) : null}
                        {openData !== undefined &&
                        openData.meta.total > openData.items.length ? (
                            <p className="text-muted-foreground text-sm">
                                Only the first {String(openData.items.length)}{' '}
                                of {String(openData.meta.total)} open incidents
                                were read; the verdict may be incomplete.
                            </p>
                        ) : null}
                        <p className="text-muted-foreground text-sm">
                            A blocking open incident is major. An open incident
                            that needs action, or a paused service, is degraded.
                            No open incidents and every stored service active is
                            operational.
                        </p>
                    </div>
                )}
            </Panel>

            <Panel
                title="Services"
                description="Every service in the tree, with its group, declared ports, bindings and the active flag from its own service record."
                meta={
                    reads.pending
                        ? undefined
                        : filtersActive
                          ? `${String(shownRows.length)} of ${String(rows.length)}`
                          : countServices(rows.length)
                }
                footer={
                    serviceNotes.length > 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-muted-foreground">
                                {serviceNotes.join(' ')}
                            </p>
                            {serviceRetryable ? (
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    onClick={() => {
                                        reads.refetch()
                                        retryIncidents()
                                    }}
                                >
                                    Try again
                                </Button>
                            ) : null}
                        </div>
                    ) : undefined
                }
            >
                <DataTable
                    caption="Services on the status page preview"
                    rows={shownRows}
                    getRowId={(row) => row.id}
                    minWidth={720}
                    sort={filters.sort}
                    onSortChange={(sort) => {
                        set({ sort })
                    }}
                    loading={reads.pending || openQuery.isPending}
                    error={
                        reads.treeError && rows.length === 0 ? (
                            <ReadError
                                what="the services tree"
                                onRetry={reads.refetch}
                            />
                        ) : undefined
                    }
                    toolbar={
                        <div className="flex flex-wrap items-center gap-3">
                            <SearchInput
                                className="w-full sm:w-64"
                                aria-label="Search services"
                                placeholder="Search services"
                                value={filters.q}
                                onValueChange={(q) => {
                                    set({ q })
                                }}
                                debounceMs={250}
                            />
                            <Select
                                aria-label="Group"
                                className="w-full font-mono text-xs sm:w-60"
                                value={
                                    filters.group === '' ? ALL : filters.group
                                }
                                onValueChange={(group) => {
                                    set({ group: group === ALL ? '' : group })
                                }}
                                options={[
                                    { value: ALL, label: 'All groups' },
                                    ...groupOptions,
                                ]}
                            />
                            <SegmentedControl
                                aria-label="State"
                                value={filters.state}
                                onValueChange={(state) => {
                                    set({
                                        state:
                                            SERVICE_FILTERS.find(
                                                (entry) => entry === state
                                            ) ?? 'all',
                                    })
                                }}
                                options={SERVICE_FILTERS.map((value) => ({
                                    value,
                                    label: STATE_LABEL[value],
                                }))}
                            />
                        </div>
                    }
                    columns={[
                        {
                            id: 'service',
                            header: 'Service',
                            primary: true,
                            sortable: true,
                            cell: (row) => (
                                <span className="block">
                                    {row.state === 'draft' ? (
                                        row.name
                                    ) : (
                                        <AppLink
                                            href={`/services/${encodeURIComponent(row.id)}`}
                                            className="hover:underline"
                                        >
                                            {row.name}
                                        </AppLink>
                                    )}
                                    <span className="text-muted-foreground block text-xs font-normal">
                                        {serviceTypeLabel(row.type)}
                                        {row.state === 'draft'
                                            ? ' · browser draft'
                                            : ''}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'group',
                            header: 'Group',
                            sortable: true,
                            hideBelow: 'md',
                            cell: (row) =>
                                row.groupPath === '' ? (
                                    <span className="text-muted-foreground">
                                        {row.groupName}
                                    </span>
                                ) : (
                                    row.groupPath
                                ),
                        },
                        {
                            id: 'ports',
                            header: 'Ports',
                            align: 'end',
                            hideBelow: 'lg',
                            cell: (row) =>
                                row.ports > 0 ? (
                                    String(row.ports)
                                ) : row.port === null ? (
                                    <span className="text-muted-foreground">
                                        —
                                    </span>
                                ) : (
                                    String(row.port)
                                ),
                        },
                        {
                            id: 'bindings',
                            header: 'Bindings',
                            align: 'end',
                            hideBelow: 'lg',
                            cell: (row) =>
                                row.bindings === 0 ? (
                                    <span className="text-muted-foreground">
                                        —
                                    </span>
                                ) : (
                                    String(row.bindings)
                                ),
                        },
                        {
                            id: 'active',
                            header: 'Active',
                            cell: (row) => (
                                <ServiceStateMark state={row.state} />
                            ),
                        },
                        {
                            id: 'incident',
                            header: 'Open incident',
                            cell: (row) => <IncidentMarker row={row} />,
                        },
                    ]}
                    empty={
                        filtersActive ? (
                            <EmptyState
                                title="No service matches"
                                hint="Change the search or filters, or clear them to see every service in the tree."
                                action={
                                    <Button onClick={reset}>
                                        Clear filters
                                    </Button>
                                }
                            />
                        ) : (
                            <EmptyState
                                title="No service in the tree yet"
                                hint="A status page preview lists the services that exist in your groups. Add one first; a browser-only draft has no server state."
                                action={
                                    <Button asChild variant="secondary">
                                        <AppLink href="/groups">
                                            Open groups
                                        </AppLink>
                                    </Button>
                                }
                            />
                        )
                    }
                />
            </Panel>

            {bothIncidentReadsFailed ? (
                <Panel title="Incidents">
                    <ReadError
                        what="the incident ledger"
                        onRetry={retryIncidents}
                    />
                </Panel>
            ) : (
                <>
                    <Panel
                        title="Open incidents"
                        description="Open now, newest first."
                        meta={openMeta}
                    >
                        <DataTable
                            caption="Open incidents"
                            rows={openIncidents}
                            getRowId={(row) => row.id}
                            loading={openQuery.isPending}
                            error={
                                openFailed ? (
                                    <ReadError
                                        what="the open incidents"
                                        onRetry={retryIncidents}
                                    />
                                ) : undefined
                            }
                            link={AppLink}
                            rowActions={(row) => [
                                {
                                    label: 'Open timeline',
                                    href: incidentHref(row.id),
                                },
                            ]}
                            rowActionsLabel={(row) =>
                                `Actions for ${row.title}`
                            }
                            columns={[
                                {
                                    id: 'title',
                                    header: 'Incident',
                                    primary: true,
                                    cell: (row) => (
                                        <AppLink
                                            href={incidentHref(row.id)}
                                            className="font-medium hover:underline"
                                        >
                                            {row.title}
                                        </AppLink>
                                    ),
                                },
                                {
                                    id: 'severity',
                                    header: 'Severity',
                                    cell: (row) => (
                                        <StatusMark
                                            {...incidentSeverityMark(
                                                row.severity
                                            )}
                                        />
                                    ),
                                },
                                {
                                    id: 'service',
                                    header: 'Service',
                                    hideBelow: 'md',
                                    cell: (row) =>
                                        serviceNameOf(row, serviceNames),
                                },
                                {
                                    id: 'opened',
                                    header: 'Opened',
                                    align: 'end',
                                    hideBelow: 'sm',
                                    cell: (row) => (
                                        <Time value={row.openedAt} />
                                    ),
                                },
                                {
                                    id: 'acknowledged',
                                    header: 'Acknowledged',
                                    hideBelow: 'lg',
                                    cell: (row) =>
                                        ackUnread ? (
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
                            ]}
                            empty={
                                <EmptyState
                                    title="No open incidents"
                                    hint="The ledger has nothing open. An incident opens when a notification channel pages for a failed release, a silent node or an edge fault."
                                />
                            }
                        />
                    </Panel>

                    <Panel
                        title="Recently resolved"
                        description="Closed in the last 30 days, most recently closed first."
                        meta={resolvedMeta}
                    >
                        <DataTable
                            caption="Recently resolved incidents"
                            rows={resolvedRows}
                            getRowId={(row) => row.id}
                            loading={resolvedQuery.isPending}
                            error={
                                resolvedFailed ? (
                                    <ReadError
                                        what="the recently resolved incidents"
                                        onRetry={retryIncidents}
                                    />
                                ) : undefined
                            }
                            link={AppLink}
                            rowActions={(row) => [
                                {
                                    label: 'Open timeline',
                                    href: incidentHref(row.id),
                                },
                            ]}
                            rowActionsLabel={(row) =>
                                `Actions for ${row.title}`
                            }
                            columns={[
                                {
                                    id: 'title',
                                    header: 'Incident',
                                    primary: true,
                                    cell: (row) => (
                                        <AppLink
                                            href={incidentHref(row.id)}
                                            className="font-medium hover:underline"
                                        >
                                            {row.title}
                                        </AppLink>
                                    ),
                                },
                                {
                                    id: 'severity',
                                    header: 'Severity',
                                    cell: (row) => (
                                        <StatusMark
                                            {...incidentSeverityMark(
                                                row.severity
                                            )}
                                        />
                                    ),
                                },
                                {
                                    id: 'service',
                                    header: 'Service',
                                    hideBelow: 'md',
                                    cell: (row) =>
                                        serviceNameOf(row, serviceNames),
                                },
                                {
                                    id: 'opened',
                                    header: 'Opened',
                                    align: 'end',
                                    hideBelow: 'md',
                                    cell: (row) => (
                                        <Time value={row.openedAt} />
                                    ),
                                },
                                {
                                    id: 'closed',
                                    header: 'Closed',
                                    align: 'end',
                                    cell: (row) => (
                                        <Time value={row.closedAt} />
                                    ),
                                },
                            ]}
                            empty={
                                <EmptyState
                                    title="No resolved incidents in the last 30 days"
                                    hint="Closed incidents stay in the ledger for 30 days; older ones are not shown."
                                />
                            }
                        />
                    </Panel>
                </>
            )}
        </PageFrame>
    )
}
