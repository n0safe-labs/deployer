'use client'

import { TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
    Button,
    CountBadge,
    EmptyState,
    KeyValueList,
    SegmentedControl,
    cn,
} from '@deployer/ui/dashboard'

import type { TreeState } from '@/domains/tree/core/types'
import { AppLink } from '@/lib/nav/app-link'

import {
    blastRadius,
    blastRadiusOfContainer,
    breadcrumb,
    dependencies,
    descendants,
    eventsUnder,
    type Reach,
} from '../core/query'
import { selectedTreeTarget } from '../core/selection'

import { EventRow } from './event-rail'
import { InfraGroupActions } from './infra-group-actions'
import { InfraServiceInspector } from './infra-service-inspector'
import { KindIcon, StatusLine } from './infra-visuals'
import {
    crossingWord,
    EDGE_GROUP,
    ENV_WORD,
    isContainerKind,
    KIND_WORD,
    summarise,
} from './view-model'

import type { InfraFinding } from '../core/findings'
import type { EdgeKind, InfraGraph, InfraNode } from '../types'

type Tab = 'links' | 'impact' | 'events' | 'findings'

export interface InfraSidePanelProps {
    graph: InfraGraph
    /** The stored tree the graph was built from; the actions write it back through `groups.save`. */
    state: TreeState
    nodeId: string | null
    findings: readonly InfraFinding[]
    /** Reveal, select and pan to a node on the map. */
    onFocus: (id: string, edgeId?: string) => void
    /** Replace the selection; `null` clears it after a rename or delete. */
    onSelect: (id: string | null) => void
    /** Open the existing creation sheets with this group as their parent. */
    onAddGroup: (groupId: string) => void
    onAddService: (groupId: string) => void
    /** Dim everything but these ids on the map; `null` clears. */
    onHighlight: (ids: string[] | null) => void
    highlighting: boolean
    className?: string
}

function NodeLink({
    node,
    onFocus,
}: {
    node: InfraNode
    onFocus: (id: string) => void
}) {
    return (
        <button
            type="button"
            onClick={() => {
                onFocus(node.id)
            }}
            className="hover:text-foreground flex min-w-0 items-center gap-1.5 text-left font-medium underline-offset-2 hover:underline"
        >
            <KindIcon
                kind={node.kind}
                className="text-muted-foreground size-3.5"
            />
            <span className="truncate">{node.label}</span>
            {node.envKind ? (
                <span className="text-muted-foreground text-xs font-normal">
                    {ENV_WORD[node.envKind]}
                </span>
            ) : null}
        </button>
    )
}

function ReachList({
    title,
    reach,
    empty,
    onFocus,
    onHighlight,
    highlighting,
}: {
    title: string
    reach: Reach
    empty: string
    onFocus: (id: string) => void
    onHighlight: InfraSidePanelProps['onHighlight']
    highlighting: boolean
}) {
    const nodes = reach.ordered.filter(
        (node) => node.kind !== 'router' && node.kind !== 'lb'
    )
    const groups = new Map<string, InfraNode[]>()
    for (const node of nodes) {
        const key = node.envKind
            ? ENV_WORD[node.envKind]
            : 'Not in an environment'
        groups.set(key, [...(groups.get(key) ?? []), node])
    }
    return (
        <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
                <h4 className="flex items-center gap-2 text-sm font-semibold">
                    {title} <CountBadge count={nodes.length} />
                </h4>
                {nodes.length > 0 ? (
                    <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => {
                            onHighlight(
                                highlighting
                                    ? null
                                    : nodes.map((node) => node.id)
                            )
                        }}
                    >
                        {highlighting ? 'Clear highlight' : 'Highlight on map'}
                    </Button>
                ) : null}
            </div>
            {nodes.length === 0 ? (
                <p className="text-muted-foreground text-sm">{empty}</p>
            ) : (
                [...groups.entries()].map(([group, members]) => (
                    <div key={group}>
                        <p className="text-muted-foreground mb-1 text-xs font-medium">
                            {group}
                        </p>
                        <ul className="divide-border divide-y text-sm">
                            {members.map((node) => (
                                <li
                                    key={node.id}
                                    className="flex items-center justify-between gap-3 py-1.5"
                                >
                                    <NodeLink node={node} onFocus={onFocus} />
                                    <span className="text-muted-foreground shrink-0 text-xs">
                                        {(reach.distances.get(node.id) ?? 0) ===
                                        1
                                            ? 'direct'
                                            : `${String(reach.distances.get(node.id) ?? 0)} steps`}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </div>
                ))
            )}
        </section>
    )
}

/** Everything about one selected node: where it sits, what it links to, what depends on it. */
export function InfraSidePanel({
    graph,
    state,
    nodeId,
    findings,
    onFocus,
    onSelect,
    onAddGroup,
    onAddService,
    onHighlight,
    highlighting,
    className,
}: InfraSidePanelProps) {
    const [tab, setTab] = useState<Tab>('links')
    const node = nodeId
        ? graph.nodes.find((entry) => entry.id === nodeId)
        : undefined
    const target = useMemo(
        () => selectedTreeTarget(state, nodeId),
        [state, nodeId]
    )
    const byId = useMemo(
        () => new Map(graph.nodes.map((entry) => [entry.id, entry])),
        [graph]
    )

    const inside = useMemo(
        () => (node ? descendants(graph, node.id) : []),
        [graph, node]
    )
    const insideIds = useMemo(
        () =>
            new Set([
                ...(node ? [node.id] : []),
                ...inside.map((entry) => entry.id),
            ]),
        [node, inside]
    )
    const own = useMemo(() => {
        if (!node) return []
        if (!isContainerKind(node.kind))
            return graph.edges.filter(
                (edge) => edge.from === node.id || edge.to === node.id
            )
        // A container: the edges that cross its border.
        return graph.edges.filter(
            (edge) => insideIds.has(edge.from) !== insideIds.has(edge.to)
        )
    }, [graph, node, insideIds])
    const impact = useMemo(
        () => (node ? blastRadius(graph, node.id) : null),
        [graph, node]
    )
    const needs = useMemo(
        () => (node ? dependencies(graph, node.id) : null),
        [graph, node]
    )
    const containerImpact = useMemo(
        () =>
            node && isContainerKind(node.kind) && inside.length > 0
                ? blastRadiusOfContainer(graph, node.id)
                : null,
        [graph, node, inside]
    )
    const events = useMemo(
        () => (node ? eventsUnder(graph, node.id, 50) : []),
        [graph, node]
    )
    const mine = useMemo(
        () => findings.filter((finding) => insideIds.has(finding.nodeId)),
        [findings, insideIds]
    )

    if (!node) {
        return (
            <EmptyState
                className={className}
                title="Nothing selected"
                hint="Select something on the map or in the list to see its links, what depends on it and what happened to it."
            />
        )
    }

    const crumbs = breadcrumb(graph, node.id)
    const counts: Partial<Record<InfraNode['kind'], number>> = {}
    for (const entry of inside)
        counts[entry.kind] = (counts[entry.kind] ?? 0) + 1

    const edgeGroups = new Map<string, typeof own>()
    for (const edge of own) {
        const outgoing =
            edge.from === node.id ||
            (isContainerKind(node.kind) && insideIds.has(edge.from))
        const kind: EdgeKind = edge.kind
        const key = `${kind}|${outgoing ? 'out' : 'in'}`
        edgeGroups.set(key, [...(edgeGroups.get(key) ?? []), edge])
    }

    return (
        <div className={cn('flex flex-col gap-4 p-4', className)}>
            <nav
                aria-label="Where this sits"
                className="text-muted-foreground flex flex-wrap items-center gap-x-1 text-xs"
            >
                {crumbs.map((crumb, index) => (
                    <span key={crumb.id} className="flex items-center gap-1">
                        {index > 0 ? <span aria-hidden>/</span> : null}
                        {crumb.id === node.id ? (
                            <span
                                className="text-foreground"
                                aria-current="location"
                            >
                                {crumb.label}
                            </span>
                        ) : (
                            <button
                                type="button"
                                className="hover:text-foreground underline-offset-2 hover:underline"
                                onClick={() => {
                                    onFocus(crumb.id)
                                }}
                            >
                                {crumb.label}
                            </button>
                        )}
                    </span>
                ))}
            </nav>

            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    <h3 className="flex items-center gap-2 font-sans text-base font-semibold">
                        <KindIcon
                            kind={node.kind}
                            className="text-muted-foreground"
                        />
                        <span className="truncate">{node.label}</span>
                    </h3>
                    <p className="text-muted-foreground mt-0.5 text-sm">
                        {node.envKind && node.kind === 'environment'
                            ? `${ENV_WORD[node.envKind]} environment`
                            : KIND_WORD[node.kind]}
                        {node.sublabel ? ` · ${node.sublabel}` : ''}
                    </p>
                </div>
                <div className="flex items-center gap-3">
                    <StatusLine status={node.status} />
                    {node.href ? (
                        <Button asChild size="sm">
                            <AppLink href={node.href}>Open</AppLink>
                        </Button>
                    ) : null}
                </div>
            </div>

            {target?.kind === 'group' && target.direct ? (
                <InfraGroupActions
                    state={state}
                    target={target}
                    onSelect={onSelect}
                    onAddGroup={onAddGroup}
                    onAddService={onAddService}
                />
            ) : null}

            <KeyValueList
                items={[
                    { label: 'Scope', value: node.scope },
                    ...(node.envKind
                        ? [
                              {
                                  label: 'Environment',
                                  value: ENV_WORD[node.envKind],
                              },
                          ]
                        : []),
                    // A stored service's replica count is read from its row below; the graph's is the browser topology.
                    ...Object.entries(node.meta)
                        .filter(
                            ([label]) =>
                                !(
                                    target?.kind === 'service' &&
                                    label === 'Replicas'
                                )
                        )
                        .map(([label, value]) => ({ label, value })),
                ]}
            />

            {target?.kind === 'service' ? (
                <InfraServiceInspector
                    key={target.service.id}
                    target={target}
                    onSelect={onSelect}
                    onAddGroup={onAddGroup}
                    onAddService={onAddService}
                />
            ) : null}

            {inside.length > 0 ? (
                <section>
                    <h4 className="text-sm font-semibold">What is inside</h4>
                    <p className="text-muted-foreground text-sm">
                        {summarise(counts, 6)}
                    </p>
                </section>
            ) : null}

            <SegmentedControl
                aria-label="Details"
                size="sm"
                value={tab}
                onValueChange={(value) => {
                    setTab(
                        value === 'impact' ||
                            value === 'events' ||
                            value === 'findings'
                            ? value
                            : 'links'
                    )
                }}
                options={[
                    { value: 'links', label: 'Links' },
                    { value: 'impact', label: 'Impact' },
                    {
                        value: 'events',
                        label: `Events${events.length > 0 ? ` (${String(events.length)})` : ''}`,
                    },
                    {
                        value: 'findings',
                        label: `Findings${mine.length > 0 ? ` (${String(mine.length)})` : ''}`,
                    },
                ]}
            />

            {tab === 'links' ? (
                edgeGroups.size === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        {isContainerKind(node.kind)
                            ? 'Nothing outside connects directly to this container. Open it to see what is inside.'
                            : 'No links.'}
                    </p>
                ) : (
                    [...edgeGroups.entries()].map(([key, edges]) => {
                        const [kind = 'routes', direction = 'out'] =
                            key.split('|')
                        const titles = EDGE_GROUP[kind as EdgeKind]
                        return (
                            <section key={key}>
                                <h4 className="mb-1 text-sm font-semibold">
                                    {direction === 'out'
                                        ? titles.out
                                        : titles.in}
                                </h4>
                                <ul className="divide-border divide-y text-sm">
                                    {edges.map((edge) => {
                                        const otherId =
                                            direction === 'out'
                                                ? edge.to
                                                : edge.from
                                        const other = byId.get(otherId)
                                        const crossing = crossingWord(edge)
                                        return (
                                            <li
                                                key={edge.id}
                                                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5"
                                            >
                                                {other ? (
                                                    <button
                                                        type="button"
                                                        className="hover:text-foreground flex min-w-0 items-center gap-1.5 text-left font-medium underline-offset-2 hover:underline"
                                                        onClick={() => {
                                                            onFocus(
                                                                other.id,
                                                                edge.id
                                                            )
                                                        }}
                                                    >
                                                        <KindIcon
                                                            kind={other.kind}
                                                            className="text-muted-foreground size-3.5"
                                                        />
                                                        <span className="truncate">
                                                            {other.label}
                                                        </span>
                                                        {other.envKind ? (
                                                            <span className="text-muted-foreground text-xs font-normal">
                                                                {
                                                                    ENV_WORD[
                                                                        other
                                                                            .envKind
                                                                    ]
                                                                }
                                                            </span>
                                                        ) : null}
                                                    </button>
                                                ) : (
                                                    <span>{otherId}</span>
                                                )}
                                                <span className="flex items-center gap-2 text-xs">
                                                    {edge.label ? (
                                                        <span className="text-muted-foreground">
                                                            {edge.label}
                                                        </span>
                                                    ) : null}
                                                    {crossing ? (
                                                        <span className="text-fault flex items-center gap-1 font-medium">
                                                            <TriangleAlert
                                                                aria-hidden
                                                                className="size-3.5"
                                                            />
                                                            {crossing}
                                                        </span>
                                                    ) : null}
                                                </span>
                                            </li>
                                        )
                                    })}
                                </ul>
                            </section>
                        )
                    })
                )
            ) : null}

            {tab === 'impact' && impact && needs ? (
                <div className="flex flex-col gap-5">
                    {containerImpact ? (
                        <p className="bg-muted/50 rounded-lg p-3 text-sm">
                            If this whole {node.kind} goes down:{' '}
                            <strong>
                                {containerImpact.length === 0
                                    ? 'nothing outside it breaks.'
                                    : `${String(containerImpact.length)} ${containerImpact.length === 1 ? 'thing' : 'things'} outside it ${containerImpact.length === 1 ? 'breaks' : 'break'}.`}
                            </strong>
                            {containerImpact.length > 0 ? (
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    className="ml-2"
                                    onClick={() => {
                                        onHighlight(
                                            highlighting
                                                ? null
                                                : containerImpact.map(
                                                      (entry) => entry.id
                                                  )
                                        )
                                    }}
                                >
                                    {highlighting
                                        ? 'Clear highlight'
                                        : 'Highlight on map'}
                                </Button>
                            ) : null}
                        </p>
                    ) : null}
                    <ReachList
                        title="Breaks if this goes down"
                        reach={impact}
                        empty="Nothing depends on this."
                        onFocus={onFocus}
                        onHighlight={onHighlight}
                        highlighting={highlighting}
                    />
                    <ReachList
                        title="Needs in order to work"
                        reach={needs}
                        empty="It does not depend on anything else."
                        onFocus={onFocus}
                        onHighlight={onHighlight}
                        highlighting={highlighting}
                    />
                </div>
            ) : null}

            {tab === 'events' ? (
                events.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No events here yet.
                    </p>
                ) : (
                    <ul className="-mx-4">
                        {events.map((event) => (
                            <EventRow
                                key={event.id}
                                event={event}
                                graph={graph}
                                onFocus={onFocus}
                            />
                        ))}
                    </ul>
                )
            ) : null}

            {tab === 'findings' ? (
                mine.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No findings for this {node.kind}.
                    </p>
                ) : (
                    <ul className="flex flex-col gap-3">
                        {mine.map((finding) => (
                            <li key={finding.id}>
                                <button
                                    type="button"
                                    className="hover:bg-muted/60 -mx-2 flex w-[calc(100%+1rem)] flex-col items-start gap-0.5 rounded-lg px-2 py-1.5 text-left"
                                    onClick={() => {
                                        if (finding.edgeId === undefined) {
                                            onFocus(finding.nodeId)
                                        } else {
                                            onFocus(
                                                finding.nodeId,
                                                finding.edgeId
                                            )
                                        }
                                    }}
                                >
                                    <span
                                        className={cn(
                                            'text-sm font-medium',
                                            finding.severity === 'danger' &&
                                                'text-fault'
                                        )}
                                    >
                                        {finding.title}
                                    </span>
                                    <span className="text-muted-foreground text-sm">
                                        {finding.detail}
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                )
            ) : null}
        </div>
    )
}
