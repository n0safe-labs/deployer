import { ORPCError } from '@orpc/client'

import { standardDomainErrorPayloadSchema } from '@deployer/orpc-utils'

import type {
    ConfigRepository,
    DependencyLinkMode,
    ResolvedDependencyEdge,
    ResolvedDependencyNode,
} from '@/domains/config-source/contract'

/** Deterministic on the server and in the browser (no locale, no time zone). */
export function formatCommitTime(iso: string): string {
    const parsed = new Date(iso)
    if (Number.isNaN(parsed.getTime())) return iso
    return `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

export const SYNC_STATUS_META: Record<
    ConfigRepository['syncStatus'],
    { readonly label: string; readonly tone: BadgeTone }
> = {
    'in-sync': { label: 'In sync', tone: 'success-subtle' },
    behind: { label: 'Behind', tone: 'warning-subtle' },
    ahead: { label: 'Ahead', tone: 'info-subtle' },
    diverged: { label: 'Diverged', tone: 'danger-subtle' },
    unknown: { label: 'Unknown', tone: 'neutral' },
}

/**
 * True when the failure says the API does not SERVE the config-source
 * procedures — as opposed to a served procedure answering with a domain error
 * (a project with no repository legitimately answers NOT_FOUND with the
 * standard domain payload).
 *
 * The distinction matters: the first case is a backend gap the page must name,
 * the second is a real state the page must render.
 */
export function isConfigSourceProcedureMissing(error: unknown): boolean {
    if (error instanceof ORPCError) {
        // A SERVED procedure reports a domain failure with the standard payload.
        // A route the API does not implement has no payload — that is the gap.
        if (standardDomainErrorPayloadSchema.safeParse(error.data).success) {
            return false
        }
        if (error.code === 'NOT_IMPLEMENTED' || error.code === 'NOT_FOUND') {
            return true
        }
    }

    const message = error instanceof Error ? error.message.toLowerCase() : ''
    return message.includes('not found') || message.includes('not implemented')
}

type BadgeTone =
    | 'default'
    | 'secondary'
    | 'destructive'
    | 'success'
    | 'warning'
    | 'info'
    | 'success-subtle'
    | 'warning-subtle'
    | 'danger-subtle'
    | 'info-subtle'
    | 'neutral'
    | 'outline'
    | 'ghost'

export interface DependencyModeMeta {
    readonly label: string
    readonly hint: string
    readonly tone: BadgeTone
}

/** PROJ-164 mode → what it means for the preview run. */
export const DEPENDENCY_MODE_META: Record<
    DependencyLinkMode,
    DependencyModeMeta
> = {
    shared: {
        label: 'Shared',
        hint: 'One resource serves every preview; teardown never removes it.',
        tone: 'info-subtle',
    },
    staging: {
        label: 'Staging',
        hint: 'Reuses the staging instance instead of creating one.',
        tone: 'neutral',
    },
    isolated: {
        label: 'Isolated',
        hint: 'Created per preview run, removed with that run.',
        tone: 'success-subtle',
    },
    ephemeral: {
        label: 'Ephemeral',
        hint: 'Empty instance per run, seeded then discarded.',
        tone: 'warning-subtle',
    },
    external: {
        label: 'External',
        hint: 'Lives outside the platform; only the link is injected.',
        tone: 'outline',
    },
}

export interface DependencyEdgeView extends ResolvedDependencyEdge {
    readonly fromLabel: string
    readonly toLabel: string
}

/**
 * Join edges to node labels for rendering. Nodes the plan omitted are named by
 * their id rather than silently dropped — an unlabelled edge is still a link.
 */
export function describeDependencyEdges(graph: {
    nodes: readonly ResolvedDependencyNode[]
    edges: readonly ResolvedDependencyEdge[]
}): readonly DependencyEdgeView[] {
    const labels = new Map(graph.nodes.map((node) => [node.id, node.service]))
    return graph.edges.map((edge) => ({
        ...edge,
        fromLabel: labels.get(edge.from) ?? edge.from,
        toLabel: labels.get(edge.to) ?? edge.to,
    }))
}

/** Counts per mode, for the compact summary line above the graph. */
export function countDependencyModes(
    nodes: readonly ResolvedDependencyNode[]
): readonly { mode: DependencyLinkMode; count: number }[] {
    const counts = new Map<DependencyLinkMode, number>()
    for (const node of nodes) {
        counts.set(node.mode, (counts.get(node.mode) ?? 0) + 1)
    }
    return [...counts.entries()].map(([mode, count]) => ({ mode, count }))
}

/** One-line plan summary; zero counts stay visible so "nothing changed" reads as such. */
export function summarizePlan(plan: {
    summary: {
        create: number
        update: number
        delete: number
        noChange: number
    }
}): string {
    const { create, update, delete: removed, noChange } = plan.summary
    return [
        `${String(create)} create`,
        `${String(update)} update`,
        `${String(removed)} delete`,
        `${String(noChange)} no change`,
    ].join(' · ')
}
