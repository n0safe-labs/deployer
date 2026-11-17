'use client'

import { ArrowRight, Link2 } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import type {
    DependencyLinkMode,
    ResolvedDependencyGraph,
} from '@/domains/config-source/contract'

import {
    DEPENDENCY_MODE_META,
    countDependencyModes,
    describeDependencyEdges,
} from '../_utils/config-source'

/**
 * PROJ-164 — the resolved dependency graph of a preview/multi-app plan.
 *
 * The plan has already resolved every mode and link server-side; this renders
 * that resolution (mode, environment, injected link) instead of re-deriving it.
 */
export function ResolvedDependencyGraphPanel({
    graph,
}: {
    graph: ResolvedDependencyGraph
}) {
    if (graph.nodes.length === 0) {
        return (
            <p className="text-muted-foreground text-sm">
                The plan resolved no service dependencies.
            </p>
        )
    }

    const counts = countDependencyModes(graph.nodes)
    const edges = describeDependencyEdges(graph)

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
                {counts.map(({ mode, count }) => (
                    <Badge
                        key={mode}
                        variant={DEPENDENCY_MODE_META[mode].tone}
                        title={DEPENDENCY_MODE_META[mode].hint}
                    >
                        {DEPENDENCY_MODE_META[mode].label} · {count}
                    </Badge>
                ))}
            </div>

            <ul className="space-y-2">
                {graph.nodes.map((node) => (
                    <DependencyNodeRow key={node.id} node={node} />
                ))}
            </ul>

            {edges.length > 0 ? (
                <div className="space-y-1.5">
                    <p className="text-muted-foreground text-xs font-medium">
                        Injected links
                    </p>
                    <ul className="space-y-1">
                        {edges.map((edge) => (
                            <li
                                key={`${edge.from}->${edge.to}:${edge.link}`}
                                className="flex flex-wrap items-center gap-2 text-xs"
                            >
                                <span className="font-mono">
                                    {edge.fromLabel}
                                </span>
                                <ArrowRight
                                    aria-hidden
                                    className="text-muted-foreground size-3"
                                />
                                <span className="font-mono">
                                    {edge.toLabel}
                                </span>
                                <Link2
                                    aria-hidden
                                    className="text-muted-foreground size-3"
                                />
                                <span className="font-mono">{edge.link}</span>
                                {edge.secret ? (
                                    <Badge variant="neutral">secret ref</Badge>
                                ) : (
                                    <Badge variant="ghost">literal</Badge>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            ) : (
                <p className="text-muted-foreground text-xs">
                    The plan declares no injected links.
                </p>
            )}
        </div>
    )
}

function DependencyNodeRow({
    node,
}: {
    node: ResolvedDependencyGraph['nodes'][number]
}) {
    return (
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
            <div className="min-w-0">
                <p className="truncate text-sm font-medium">{node.service}</p>
                <p className="text-muted-foreground truncate text-xs">
                    {node.target ?? 'target resolved at apply'}
                    {node.environment ? ` · ${node.environment}` : ''}
                </p>
            </div>
            <ModeBadge mode={node.mode} />
        </li>
    )
}

function ModeBadge({ mode }: { mode: DependencyLinkMode }) {
    const meta = DEPENDENCY_MODE_META[mode]
    return (
        <Badge variant={meta.tone} title={meta.hint}>
            {meta.label}
        </Badge>
    )
}
