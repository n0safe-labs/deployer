'use client'

import { ChevronDown, Download, Pause, Play } from 'lucide-react'
import { useMemo, useState } from 'react'

import { useEventStream } from '@/domains/swarm/hooks'
import {
    EVENT_TYPES,
    eventsToJson,
    filterEvents,
    filterSummary,
    rawEvent,
    toggleValue,
    type EngineEventLike,
} from '@/domains/swarm/model'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'
import { PreviewBadge, PreviewNote } from '@/mocks/preview-note'

import {
    Badge,
    Button,
    Checkbox,
    CodeBlock,
    DataTable,
    EmptyState,
    KeyValueList,
    PageFrame,
    PageHeader,
    Popover,
    PopoverContent,
    PopoverTrigger,
    SearchInput,
    Sheet,
    SheetContent,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { FleetTabs } from '../_components/fleet-tabs'

const LIST = {
    q: param.string(),
    types: param.list(),
    nodes: param.list(),
}

const SHOWN = 300

function download(name: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
}

function clock(iso: string): string {
    return iso.slice(11, 19)
}

function summarize(event: EngineEventLike): string {
    const pairs = Object.entries(event.attributes).map(([key, value]) => `${key}=${value}`)
    return pairs.length === 0 ? '—' : pairs.join(', ')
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
                <Button variant="secondary" size="sm" aria-label={`Filter by ${noun}`}>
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
                        <p className="text-muted-foreground text-sm">No {noun}s seen yet.</p>
                    ) : (
                        options.map((option) => (
                            <Checkbox
                                key={option}
                                checked={selected.includes(option)}
                                onCheckedChange={() => onChange(toggleValue(selected, option, options))}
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
                        onClick={() => onChange([])}
                    >
                        Show all {noun}s
                    </Button>
                </div>
            </PopoverContent>
        </Popover>
    )
}

export default function FleetEventsPage() {
    const { state, set, reset } = useUrlState(LIST)
    const { events, paused, setPaused, context } = useEventStream()
    const [open, setOpen] = useState<EngineEventLike | null>(null)

    const nodeOptions = useMemo(
        () => [...new Set([...context.nodes, ...events.map((event) => event.node)])].sort(),
        [context.nodes, events]
    )
    const filtered = useMemo(
        () => filterEvents(events, { types: state.types, nodes: state.nodes, query: state.q }),
        [events, state.types, state.nodes, state.q]
    )
    const shown = filtered.slice(0, SHOWN)
    const filtering = state.q.trim() !== '' || state.types.length > 0 || state.nodes.length > 0

    return (
        <PageFrame>
            <PageHeader
                title="Events"
                description="What the Docker engines and the swarm report as it happens: containers starting and dying, images pulled, networks and services changing."
                meta={
                    <div className="flex flex-wrap items-center gap-3">
                        {paused ? (
                            <StatusMark tone="idle" word="Paused" />
                        ) : (
                            <StatusMark tone="live" word="Streaming" />
                        )}
                        <PreviewBadge />
                    </div>
                }
                actions={
                    <>
                        <Button
                            variant="secondary"
                            iconStart={paused ? <Play aria-hidden /> : <Pause aria-hidden />}
                            onClick={() => setPaused(!paused)}
                        >
                            {paused ? 'Resume' : 'Pause'}
                        </Button>
                        <Button
                            variant="secondary"
                            iconStart={<Download aria-hidden />}
                            disabled={filtered.length === 0}
                            onClick={() =>
                                download(
                                    `engine-events-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`,
                                    eventsToJson(filtered)
                                )
                            }
                        >
                            Export
                        </Button>
                    </>
                }
            />
            <FleetTabs />
            <PreviewNote what="The events" />
            <DataTable
                caption="Engine events, newest first"
                rows={shown}
                getRowId={(event) => event.id}
                onRowClick={(event) => setOpen(event)}
                columns={[
                    {
                        id: 'time',
                        header: 'Time',
                        primary: true,
                        cell: (event) => (
                            <button
                                type="button"
                                className="rounded-md font-mono text-xs hover:underline"
                                aria-label={`Open event: ${event.type} ${event.action} ${event.actor.name}`}
                                onClick={(click) => {
                                    click.stopPropagation()
                                    setOpen(event)
                                }}
                            >
                                {clock(event.at)}
                            </button>
                        ),
                    },
                    { id: 'node', header: 'Node', hideBelow: 'sm', cell: (event) => event.node },
                    { id: 'type', header: 'Type', cell: (event) => <Badge>{event.type}</Badge> },
                    {
                        id: 'action',
                        header: 'Action',
                        cell: (event) => (
                            <span className="font-mono text-xs">{event.action}</span>
                        ),
                    },
                    { id: 'actor', header: 'Actor', cell: (event) => event.actor.name },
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
                            placeholder="Search action, actor or attribute"
                            value={state.q}
                            onValueChange={(q) => set({ q })}
                            debounceMs={200}
                        />
                        <FilterPopover
                            noun="type"
                            options={EVENT_TYPES}
                            selected={state.types}
                            onChange={(types) => set({ types })}
                        />
                        <FilterPopover
                            noun="node"
                            options={nodeOptions}
                            selected={state.nodes}
                            onChange={(nodes) => set({ nodes })}
                        />
                    </div>
                }
                loading={events.length === 0 && !filtering}
                empty={
                    filtering ? (
                        <EmptyState
                            title="No event matches"
                            hint="Widen the type or node filters, or clear the search. New events keep arriving while the stream runs."
                            action={
                                <Button variant="secondary" onClick={reset}>
                                    Clear filters
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No events yet"
                            hint="Events appear here as soon as an engine reports one."
                        />
                    )
                }
                footer={
                    <p className="text-muted-foreground px-4 py-3 text-sm">
                        {filtered.length > SHOWN
                            ? `Showing the newest ${String(SHOWN)} of ${String(filtered.length)} matching events. Export saves all of them.`
                            : `${String(filtered.length)} ${filtered.length === 1 ? 'event' : 'events'}${filtering ? ' match' : ''}. The last 1,000 are kept.`}
                    </p>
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
                        title={`${open.type} ${open.action}`}
                        description={`${open.actor.name} on ${open.node}`}
                    >
                        <div className="space-y-6">
                            <KeyValueList
                                items={[
                                    { label: 'Time', value: <Time value={open.at} mode="absolute" /> },
                                    { label: 'Node', value: open.node },
                                    { label: 'Type', value: open.type },
                                    { label: 'Action', value: open.action },
                                    { label: 'Actor', value: open.actor.name },
                                    { label: 'Actor id', value: open.actor.id, mono: true },
                                ]}
                            />
                            <CodeBlock
                                label="Raw event JSON"
                                code={JSON.stringify(rawEvent(open), null, 2)}
                                maxHeight="24rem"
                            />
                        </div>
                    </SheetContent>
                </Sheet>
            ) : null}
        </PageFrame>
    )
}
