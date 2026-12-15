'use client'

import { ChevronDown, Download, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import {
    Badge,
    Button,
    Checkbox,
    CodeBlock,
    DataTable,
    EmptyState,
    KeyValueList,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    Popover,
    PopoverContent,
    PopoverTrigger,
    ReadError,
    SearchInput,
    Select,
    Sheet,
    SheetContent,
    Time,
} from '@deployer/ui/dashboard'

import { useFleetOverview } from '@/domains/fleet/hooks'
import {
    useFleetSwarmEvents,
    type FleetEngineEvent,
} from '@/domains/fleet/hooks/swarm-hooks'
import { eventNodeLabel } from '@/domains/fleet/models/task-history-model'
import { EVENT_TYPES, filterSummary, toggleValue } from '@/domains/swarm/model'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { FleetTabs } from '../_components/fleet-tabs'
import { EventRetentionPanel } from './_components/event-retention-panel'

const LIST = {
    q: param.string(),
    types: param.list(),
    nodeId: param.string(),
    offset: param.int(0, { min: 0 }),
    limit: param.int(50, { min: 1, max: 100 }),
}

function download(name: string, text: string) {
    const url = URL.createObjectURL(
        new Blob([text], { type: 'application/json;charset=utf-8' })
    )
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
}

function summarize(event: FleetEngineEvent): string {
    const pairs = Object.entries(event.attributes).map(
        ([key, value]) => `${key}=${value}`
    )
    return pairs.length === 0 ? (event.message ?? '—') : pairs.join(', ')
}

const STATUS_LABEL: Record<string, string> = {
    queued: 'Queued',
    running: 'Running',
    completed: 'Completed',
    error: 'Error',
    info: 'Info',
}

const SEVERITY_LABEL: Record<FleetEngineEvent['severity'], string> = {
    info: 'Info',
    warning: 'Warning',
    error: 'Error',
}

/** The engine's status is a free string; known values get their label, anything else is at least capitalised. */
function statusLabel(status: string): string {
    const known = STATUS_LABEL[status]
    if (known !== undefined) return known
    return status === ''
        ? '—'
        : status.charAt(0).toUpperCase() + status.slice(1)
}

function FilterPopover({
    noun,
    options,
    selected,
    onChange,
}: {
    noun: string
    options: readonly string[]
    selected: readonly string[]
    onChange: (next: string[]) => void
}) {
    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button
                    variant="secondary"
                    size="sm"
                    aria-label={`Filter by ${noun}`}
                >
                    {filterSummary(selected, noun)}
                    <ChevronDown aria-hidden className="size-4" />
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64">
                <fieldset className="space-y-3">
                    <legend className="mb-2 text-sm font-medium">
                        Show {noun}s
                    </legend>
                    {options.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No {noun}s seen yet.
                        </p>
                    ) : (
                        options.map((option) => (
                            <Checkbox
                                key={option}
                                checked={selected.includes(option)}
                                onCheckedChange={() => {
                                    onChange(
                                        toggleValue(selected, option, options)
                                    )
                                }}
                                label={option}
                            />
                        ))
                    )}
                </fieldset>
                <div className="mt-4 flex justify-end">
                    <Button
                        size="sm"
                        variant="quiet"
                        disabled={selected.length === 0}
                        onClick={() => {
                            onChange([])
                        }}
                    >
                        Show all {noun}s
                    </Button>
                </div>
            </PopoverContent>
        </Popover>
    )
}

export default function FleetEventsPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const query = useFleetSwarmEvents({
        sources: state.types,
        q: state.q,
        nodeId: state.nodeId,
        limit: state.limit,
        offset: state.offset,
    })
    const overview = useFleetOverview()
    const [open, setOpen] = useState<FleetEngineEvent | null>(null)
    const data = query.data
    const rows = data?.items ?? []
    const filtering =
        state.q.trim() !== '' || state.types.length > 0 || state.nodeId !== ''
    const nodeOptions = Array.from(
        new Map(
            (overview.data?.nodes ?? [])
                .filter((node) => node.swarmNodeId !== null)
                .map((node) => [
                    node.swarmNodeId ?? node.id,
                    `${node.name}${node.engineState === 'down' ? ' (down)' : ''}`,
                ])
        ).entries()
    ).map(([value, label]) => ({ value, label }))
    if (
        state.nodeId !== '' &&
        !nodeOptions.some((option) => option.value === state.nodeId)
    ) {
        nodeOptions.push({
            value: state.nodeId,
            label: `${state.nodeId} (not listed)`,
        })
    }
    const nodeSelectOptions = [
        { value: 'all', label: 'All nodes' },
        ...nodeOptions,
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Events"
                description="Persisted engine events recorded fleet-wide by the runtime from node-tagged streams. Older events may lack a node tag. This is a snapshot; Refresh to read it again."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => void query.refetch()}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="secondary"
                            iconStart={<Download aria-hidden />}
                            disabled={rows.length === 0}
                            onClick={() => {
                                download(
                                    `engine-events-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`,
                                    JSON.stringify(rows, null, 2)
                                )
                            }}
                        >
                            Export page
                        </Button>
                    </>
                }
            />
            <FleetTabs />
            <EventRetentionPanel />
            <DataTable
                caption="Persisted engine events, newest first"
                rows={rows}
                getRowId={(event) => event.id}
                onRowClick={(event) => {
                    setOpen(event)
                }}
                columns={[
                    {
                        id: 'time',
                        header: 'Time',
                        primary: true,
                        cell: (event) => (
                            <button
                                type="button"
                                className="rounded-md hover:underline"
                                aria-label={`Open event: ${event.source} ${event.action} ${event.actorName ?? event.actorId ?? ''}`}
                                onClick={(click) => {
                                    click.stopPropagation()
                                    setOpen(event)
                                }}
                            >
                                <Time value={event.at} />
                            </button>
                        ),
                    },
                    {
                        id: 'node',
                        header: 'Node',
                        cell: (event) => eventNodeLabel(event),
                    },
                    {
                        id: 'type',
                        header: 'Type',
                        cell: (event) => <Badge>{event.source}</Badge>,
                    },
                    {
                        id: 'action',
                        header: 'Action',
                        cell: (event) => (
                            <span className="font-mono text-xs">
                                {event.action}
                            </span>
                        ),
                    },
                    {
                        id: 'actor',
                        header: 'Actor',
                        cell: (event) =>
                            event.actorName ?? event.actorId ?? '—',
                    },
                    {
                        id: 'attributes',
                        header: 'Attributes',
                        hideBelow: 'lg',
                        cell: (event) => (
                            <span className="text-muted-foreground block max-w-sm truncate font-mono text-xs">
                                {summarize(event)}
                            </span>
                        ),
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search events"
                            placeholder="Search action or message"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={200}
                        />
                        <Select
                            aria-label="Filter events by node"
                            className="w-56"
                            value={state.nodeId === '' ? 'all' : state.nodeId}
                            onValueChange={(value) => {
                                set({ nodeId: value === 'all' ? '' : value })
                            }}
                            options={nodeSelectOptions}
                        />
                        <FilterPopover
                            noun="type"
                            options={EVENT_TYPES}
                            selected={state.types}
                            onChange={(types) => {
                                set({ types })
                            }}
                        />
                    </div>
                }
                loading={query.isPending}
                notChecked={
                    data?.notChecked.includes('events') ? (
                        <NotChecked
                            sources={['the persisted engine events']}
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                error={
                    query.isError && !data ? (
                        <ReadError
                            what="the events"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    filtering ? (
                        <EmptyState
                            title="No event matches"
                            hint="Widen the type or node filters, or clear the search."
                            action={
                                <Button variant="secondary" onClick={reset}>
                                    Clear filters
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No events yet"
                            hint="Persisted engine events appear here as the runtime records them."
                        />
                    )
                }
                footer={
                    <div>
                        <Pagination
                            offset={state.offset}
                            limit={state.limit}
                            {...(data?.total == null
                                ? { count: rows.length }
                                : { total: data.total })}
                            onOffsetChange={(offset) => {
                                set({ offset })
                            }}
                            onLimitChange={(limit) => {
                                set({ limit, offset: 0 })
                            }}
                        />
                        <p className="text-muted-foreground px-4 pb-3 text-sm">
                            Events are stored fleet-wide by the runtime from
                            node-tagged streams. Rows recorded before node
                            tagging show Not recorded; an unresolved node id
                            shows Node record unavailable.
                        </p>
                    </div>
                }
            />

            {open ? (
                <Sheet
                    open
                    onOpenChange={(next) => {
                        if (!next) setOpen(null)
                    }}
                >
                    <SheetContent
                        size="lg"
                        title={`${open.source} ${open.action}`}
                        description={
                            open.actorName ?? open.actorId ?? 'Unknown actor'
                        }
                    >
                        <div className="space-y-6">
                            <KeyValueList
                                items={[
                                    {
                                        label: 'Time',
                                        value: (
                                            <Time
                                                value={open.at}
                                                mode="absolute"
                                            />
                                        ),
                                    },
                                    { label: 'Source', value: open.source },
                                    { label: 'Action', value: open.action },
                                    {
                                        label: 'Node',
                                        value: eventNodeLabel(open),
                                    },
                                    {
                                        label: 'Node id',
                                        value: open.nodeId,
                                        mono: true,
                                    },
                                    {
                                        label: 'Status',
                                        value: statusLabel(open.status),
                                    },
                                    {
                                        label: 'Severity',
                                        value: SEVERITY_LABEL[open.severity],
                                    },
                                    { label: 'Actor', value: open.actorName },
                                    {
                                        label: 'Actor id',
                                        value: open.actorId,
                                        mono: true,
                                    },
                                    { label: 'Message', value: open.message },
                                ]}
                            />
                            <CodeBlock
                                label="Event attributes"
                                code={JSON.stringify(open.attributes, null, 2)}
                                lang="json"
                                maxHeight="24rem"
                            />
                        </div>
                    </SheetContent>
                </Sheet>
            ) : null}
        </PageFrame>
    )
}
