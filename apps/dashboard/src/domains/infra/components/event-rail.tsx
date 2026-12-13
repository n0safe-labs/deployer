'use client'

import { useMemo, useState } from 'react'

import { EmptyState, Select, Time, cn } from '@deployer/ui/dashboard'

import { eventsUnder } from '../core/query'

import { KindIcon } from './infra-visuals'

import type { EventKind, EventSeverity, InfraEvent, InfraGraph } from '../types'

const SEVERITY_WORD: Record<EventSeverity, string> = {
    info: 'Info',
    warn: 'Warning',
    danger: 'Failure',
}
const SEVERITY_CLASS: Record<EventSeverity, string> = {
    info: 'text-muted-foreground',
    warn: 'text-foreground font-semibold',
    danger: 'text-fault font-semibold',
}

export const EVENT_KIND_WORD: Record<EventKind, string> = {
    release: 'Deployment',
    deploy: 'Deploy',
    scale: 'Scale',
    incident: 'Incident',
    config: 'Config',
    preview: 'Preview',
    access: 'Access',
    alert: 'Alert',
}

/** One event as a row: severity word, what happened, where, and when. The place is a button. */
export function EventRow({
    event,
    graph,
    onFocus,
}: {
    event: InfraEvent
    graph: InfraGraph
    onFocus: (id: string) => void
}) {
    const node = graph.nodes.find((entry) => entry.id === event.nodeId)
    return (
        <li className="border-border flex flex-col gap-1 border-b px-4 py-2.5 last:border-b-0">
            <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className={cn('text-xs', SEVERITY_CLASS[event.severity])}>
                    {SEVERITY_WORD[event.severity]}
                </span>
                <span className="text-muted-foreground text-xs">
                    {EVENT_KIND_WORD[event.kind]}
                </span>
                <Time
                    value={event.at}
                    className="text-muted-foreground ml-auto text-xs"
                />
            </p>
            <p className="text-sm">{event.summary}</p>
            {node ? (
                <button
                    type="button"
                    onClick={() => {
                        onFocus(node.id)
                    }}
                    className="text-muted-foreground hover:text-foreground flex w-fit max-w-full items-center gap-1.5 text-left text-xs underline-offset-2 hover:underline"
                >
                    <KindIcon kind={node.kind} className="size-3.5" />
                    <span className="truncate">{node.label}</span>
                </button>
            ) : null}
        </li>
    )
}

export interface InfraEventRailProps {
    graph: InfraGraph
    /** Events under this node; `null` for the whole view. */
    scopeId: string | null
    onFocus: (id: string) => void
    className?: string
}

/** Newest first. Click an event's place to reveal and select it on the map. */
export function InfraEventRail({
    graph,
    scopeId,
    onFocus,
    className,
}: InfraEventRailProps) {
    const [kind, setKind] = useState<'all' | EventKind>('all')
    const scopeNode = scopeId
        ? graph.nodes.find((node) => node.id === scopeId)
        : undefined

    const events = useMemo(() => {
        const source = scopeNode
            ? eventsUnder(graph, scopeNode.id, 200)
            : [...graph.events].sort((a, b) => b.at.localeCompare(a.at))
        return source
            .filter((event) => kind === 'all' || event.kind === kind)
            .slice(0, 100)
    }, [graph, scopeNode, kind])

    const kinds = useMemo(
        () => [...new Set(graph.events.map((event) => event.kind))].sort(),
        [graph.events]
    )

    return (
        <div className={className}>
            <div className="border-border flex items-center justify-between gap-3 border-b px-4 py-2.5">
                <p className="text-muted-foreground min-w-0 truncate text-sm">
                    {scopeNode
                        ? `Events under ${scopeNode.label}`
                        : 'Events in the whole view'}
                </p>
                <Select
                    aria-label="Event kind"
                    className="w-36 shrink-0"
                    value={kind}
                    onValueChange={(value) => {
                        setKind(
                            value === 'all'
                                ? 'all'
                                : (kinds.find((entry) => entry === value) ??
                                      'all')
                        )
                    }}
                    options={[
                        { value: 'all', label: 'All kinds' },
                        ...kinds.map((entry) => ({
                            value: entry,
                            label: EVENT_KIND_WORD[entry],
                        })),
                    ]}
                />
            </div>
            {events.length === 0 ? (
                <EmptyState
                    title="No events"
                    hint={
                        scopeNode
                            ? 'Nothing has happened here lately.'
                            : 'Deployments and previews show up here as they happen.'
                    }
                />
            ) : (
                <ul>
                    {events.map((event) => (
                        <EventRow
                            key={event.id}
                            event={event}
                            graph={graph}
                            onFocus={onFocus}
                        />
                    ))}
                </ul>
            )}
        </div>
    )
}
