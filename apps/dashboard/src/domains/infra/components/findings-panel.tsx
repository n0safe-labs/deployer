'use client'

import { CircleAlert, Info, TriangleAlert, type LucideIcon } from 'lucide-react'

import { CountBadge, EmptyState, cn } from '@deployer/ui/dashboard'

import { KindIcon } from './infra-visuals'
import { ENV_WORD } from './view-model'

import type { FindingSeverity, InfraFinding } from '../core/findings'
import type { InfraGraph } from '../types'

const GROUPS: readonly {
    severity: FindingSeverity
    title: string
    icon: LucideIcon
    tone: string
}[] = [
    {
        severity: 'danger',
        title: 'Risks',
        icon: CircleAlert,
        tone: 'text-fault',
    },
    {
        severity: 'warn',
        title: 'Warnings',
        icon: TriangleAlert,
        tone: 'text-foreground',
    },
    {
        severity: 'info',
        title: 'Notes',
        icon: Info,
        tone: 'text-muted-foreground',
    },
]

export interface InfraFindingsPanelProps {
    findings: readonly InfraFinding[]
    graph: InfraGraph
    /** Reveal, select and pan to the node (and emphasise the edge, for a finding about a link). */
    onFocus: (nodeId: string, edgeId?: string) => void
    className?: string
}

/** What the graph says is wrong or risky, worst first. Each row takes you to the thing. */
export function InfraFindingsPanel({
    findings,
    graph,
    onFocus,
    className,
}: InfraFindingsPanelProps) {
    if (findings.length === 0) {
        return (
            <EmptyState
                className={className}
                title="No findings"
                hint="Nothing crosses a boundary it should not, and nothing failing has dependents."
            />
        )
    }
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    return (
        <div className={className}>
            {GROUPS.map((group) => {
                const rows = findings.filter(
                    (finding) => finding.severity === group.severity
                )
                if (rows.length === 0) return null
                const Icon = group.icon
                return (
                    <section key={group.severity} aria-label={group.title}>
                        <h3 className="border-border bg-muted/40 flex items-center gap-2 border-b px-4 py-2 text-sm font-semibold">
                            <Icon
                                aria-hidden
                                className={cn('size-4', group.tone)}
                            />
                            {group.title}
                            <CountBadge count={rows.length} />
                        </h3>
                        <ul>
                            {rows.map((finding) => {
                                const node = byId.get(finding.nodeId)
                                return (
                                    <li
                                        key={finding.id}
                                        className="border-border border-b last:border-b-0"
                                    >
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (
                                                    finding.edgeId === undefined
                                                ) {
                                                    onFocus(finding.nodeId)
                                                } else {
                                                    onFocus(
                                                        finding.nodeId,
                                                        finding.edgeId
                                                    )
                                                }
                                            }}
                                            className="hover:bg-muted/60 flex w-full flex-col items-start gap-1 px-4 py-3 text-left"
                                        >
                                            <span
                                                className={cn(
                                                    'text-sm font-medium',
                                                    group.severity ===
                                                        'danger' && 'text-fault'
                                                )}
                                            >
                                                {finding.title}
                                            </span>
                                            <span className="text-muted-foreground text-sm">
                                                {finding.detail}
                                            </span>
                                            {node ? (
                                                <span className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-xs">
                                                    <KindIcon
                                                        kind={node.kind}
                                                        className="size-3.5"
                                                    />
                                                    {node.label}
                                                    {node.envKind
                                                        ? ` · ${ENV_WORD[node.envKind]}`
                                                        : ''}
                                                </span>
                                            ) : null}
                                        </button>
                                    </li>
                                )
                            })}
                        </ul>
                    </section>
                )
            })}
        </div>
    )
}
