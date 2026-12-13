'use client'

import { TriangleAlert } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'

import { Badge, Button, CountBadge, cn } from '@deployer/ui/dashboard'

import { ENV_WORD } from '@/domains/infra/components/view-model'
import type { EnvKind, InfraGraph } from '@/domains/infra/types'
import { AppLink } from '@/lib/nav/app-link'

import {
    buildLinks,
    CROSSING_WORD,
    type LinkRow,
    type ReachRow,
} from './graph-model'

export interface LinksPanelProps {
    graph: InfraGraph
    /** The group's node id on the graph. */
    rootId: string
    selectedId: string | null
    /** Bring a node (and optionally one edge) into view on the map. */
    onFocus: (id: string, edgeId?: string) => void
    /** Back to the whole group. */
    onShowGroup: () => void
    envKinds: readonly EnvKind[]
    onlyCrossings: boolean
    className?: string
}

const OPEN_LINK =
    'text-live hover:bg-muted focus-visible:bg-muted shrink-0 rounded-md px-2 py-1.5 text-sm font-medium underline-offset-2 hover:underline'

function Section({
    title,
    count,
    hint,
    empty,
    children,
}: {
    title: string
    count: number
    hint: string
    empty: string
    children: ReactNode
}) {
    return (
        <section className="space-y-1">
            <h4 className="flex items-center gap-2 text-sm font-semibold">
                {title} <CountBadge count={count} />
            </h4>
            <p className="text-muted-foreground text-xs">{hint}</p>
            {count === 0 ? (
                <p className="text-muted-foreground py-1 text-sm">{empty}</p>
            ) : (
                <ul className="divide-border divide-y">{children}</ul>
            )}
        </section>
    )
}

function LinkItem({
    row,
    onFocus,
}: {
    row: LinkRow
    onFocus: LinksPanelProps['onFocus']
}) {
    return (
        <li className="flex items-start gap-1 py-1">
            <button
                type="button"
                onClick={() => {
                    onFocus(row.focusId, row.edgeId)
                }}
                className="hover:bg-muted focus-visible:bg-muted min-w-0 flex-1 space-y-1 rounded-md px-2 py-1.5 text-left"
            >
                <span className="block text-sm break-words">
                    {row.sentence}
                </span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs">
                    {row.flags.map((flag) => (
                        <span
                            key={flag}
                            className="text-fault inline-flex items-center gap-1 font-medium"
                        >
                            <TriangleAlert aria-hidden className="size-3.5" />
                            {CROSSING_WORD[flag]}
                        </span>
                    ))}
                    <Badge className="h-5 px-1.5 text-xs">{row.kindWord}</Badge>
                    {row.detail === '' ? null : (
                        <span className="text-muted-foreground font-mono">
                            {row.detail}
                        </span>
                    )}
                </span>
                {row.envNote === '' ? null : (
                    <span className="text-muted-foreground block text-xs">
                        {row.envNote}
                    </span>
                )}
            </button>
            {row.href === null ? null : (
                <AppLink href={row.href} className={OPEN_LINK}>
                    Open<span className="sr-only"> {row.focusName}</span>
                </AppLink>
            )}
        </li>
    )
}

function ReachItem({
    row,
    onFocus,
}: {
    row: ReachRow
    onFocus: LinksPanelProps['onFocus']
}) {
    return (
        <li className="flex items-start gap-1 py-1">
            <button
                type="button"
                onClick={() => {
                    onFocus(row.id)
                }}
                className="hover:bg-muted focus-visible:bg-muted flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2 py-1.5 text-left"
            >
                <span className="text-sm font-medium break-words">
                    {row.name}
                </span>
                {row.envs.map((kind) => (
                    <Badge key={kind} className="h-5 px-1.5 text-xs">
                        {ENV_WORD[kind]}
                    </Badge>
                ))}
                <span className="text-muted-foreground text-xs">
                    {row.distance === 1
                        ? 'direct'
                        : `${String(row.distance)} steps away`}
                </span>
            </button>
            {row.href === null ? null : (
                <AppLink href={row.href} className={OPEN_LINK}>
                    Open<span className="sr-only"> {row.name}</span>
                </AppLink>
            )}
        </li>
    )
}

/**
 * "What is linked here": the connections of the selected node, or of the whole group, as
 * sentences. A row brings its node into view on the map and, when the node has a page, links to it.
 */
export function LinksPanel({
    graph,
    rootId,
    selectedId,
    onFocus,
    onShowGroup,
    envKinds,
    onlyCrossings,
    className,
}: LinksPanelProps) {
    const model = useMemo(
        () =>
            buildLinks(graph, rootId, selectedId, { envKinds, onlyCrossings }),
        [graph, rootId, selectedId, envKinds, onlyCrossings]
    )
    const scopeWord = model.wholeGroup ? 'this group' : model.subjectName

    return (
        <aside
            aria-label="What is linked here"
            className={cn(
                'border-border bg-card flex flex-col gap-5 rounded-lg border p-4',
                className
            )}
        >
            <header className="space-y-1">
                <h3 className="font-display text-xl font-semibold">
                    What is linked here
                </h3>
                <p className="text-muted-foreground text-sm">
                    {model.wholeGroup
                        ? 'Everything in this group. Select something on the map to narrow it down.'
                        : `Showing ${model.subjectName}.`}
                </p>
                {model.wholeGroup ? null : (
                    <Button size="sm" onClick={onShowGroup}>
                        Show the whole group
                    </Button>
                )}
            </header>

            <Section
                title="Connections"
                count={model.connections.length}
                hint={
                    onlyCrossings
                        ? 'Only the ones that cross a boundary.'
                        : model.wholeGroup
                          ? 'Who calls whom inside this group.'
                          : 'Every link that touches it.'
                }
                empty={
                    onlyCrossings
                        ? 'Nothing here crosses a boundary.'
                        : model.wholeGroup
                          ? 'Nothing in this group is linked yet.'
                          : 'No links.'
                }
            >
                {model.connections.map((row) => (
                    <LinkItem key={row.id} row={row} onFocus={onFocus} />
                ))}
            </Section>

            <Section
                title="Crossings that need a look"
                count={model.crossings.length}
                hint="Links that cross an environment, a group or leave the platform."
                empty={`Nothing around ${scopeWord} crosses a boundary.`}
            >
                {model.crossings.map((row) => (
                    <LinkItem key={row.id} row={row} onFocus={onFocus} />
                ))}
            </Section>

            <Section
                title="Used from outside this group"
                count={model.fromOutside.length}
                hint="Something outside depends on something here."
                empty="Nothing outside depends on this."
            >
                {model.fromOutside.map((row) => (
                    <LinkItem key={row.id} row={row} onFocus={onFocus} />
                ))}
            </Section>

            <Section
                title="Used by"
                count={model.usedBy.length}
                hint={`What stops working if ${scopeWord} goes down, directly or through other things.`}
                empty="Nothing outside depends on it."
            >
                {model.usedBy.map((row) => (
                    <ReachItem key={row.id} row={row} onFocus={onFocus} />
                ))}
            </Section>

            <Section
                title="Depends on"
                count={model.dependsOn.length}
                hint={`What ${scopeWord} needs from elsewhere in order to work.`}
                empty="It does not depend on anything else."
            >
                {model.dependsOn.map((row) => (
                    <ReachItem key={row.id} row={row} onFocus={onFocus} />
                ))}
            </Section>
        </aside>
    )
}
