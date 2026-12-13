import { blastRadius, dependencyOf } from './query'

import type { InfraEdge, InfraGraph, InfraNode } from '../types'

/**
 * What a platform engineer would flag after looking at the graph for an hour, computed.
 *
 * The rules are about boundaries, because that is where infrastructure goes wrong: a preview that
 * can reach production data, a production service that needs something in staging, a domain that
 * points at nothing, a failing service with a long list of things depending on it.
 */

export type FindingSeverity = 'info' | 'warn' | 'danger'

export interface InfraFinding {
    id: string
    severity: FindingSeverity
    /** The node to focus when the finding is opened. */
    nodeId: string
    edgeId?: string
    title: string
    detail: string
}

function nodeOf(graph: InfraGraph) {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    return (id: string): InfraNode | undefined => byId.get(id)
}

export function infraFindings(
    graph: InfraGraph,
    now: Date = new Date()
): InfraFinding[] {
    const get = nodeOf(graph)
    const findings: InfraFinding[] = []
    const add = (finding: InfraFinding) => findings.push(finding)

    for (const edge of graph.edges) {
        const link = dependencyOf(edge)
        if (!link) continue
        const dependent = get(link.dependent)
        const dependency = get(link.dependency)
        if (!dependent || !dependency) continue
        const describe = (x: InfraNode) =>
            `${x.label}${x.environmentId ? ` (${x.envKind ?? 'environment'})` : ''}`

        if (
            dependent.kind === 'preview' &&
            dependency.envKind === 'production'
        ) {
            const writes = edge.label.includes('read-write')
            add({
                id: `f:prev-prod:${edge.id}`,
                severity: writes ? 'danger' : 'warn',
                nodeId: dependent.id,
                edgeId: edge.id,
                title: 'A preview reaches production',
                detail: `${describe(dependent)} ${writes ? 'can change' : 'reads'} ${describe(dependency)}. A preview runs unreviewed code${writes ? ', so it can damage production data' : ' against production data'}.`,
            })
        } else if (
            dependent.envKind === 'production' &&
            dependency.envKind !== null &&
            dependency.envKind !== 'production'
        ) {
            add({
                id: `f:prod-dep:${edge.id}`,
                severity: 'danger',
                nodeId: dependent.id,
                edgeId: edge.id,
                title: 'Production depends on a non-production service',
                detail: `${describe(dependent)} needs ${describe(dependency)}, which is not production. When that is torn down or changed, production breaks.`,
            })
        } else if (
            dependent.envKind === 'staging' &&
            dependency.envKind === 'production'
        ) {
            add({
                id: `f:stg-prod:${edge.id}`,
                severity: 'warn',
                nodeId: dependent.id,
                edgeId: edge.id,
                title: 'Staging reads production',
                detail: `${describe(dependent)} depends on ${describe(dependency)}. Check that staging only reads, and that its data is allowed to leave production.`,
            })
        } else if (
            edge.crossProject &&
            dependency.scope !== 'global' &&
            dependency.scope !== 'platform' &&
            dependent.scope === 'project'
        ) {
            add({
                id: `f:xproject:${edge.id}`,
                severity: 'warn',
                nodeId: dependent.id,
                edgeId: edge.id,
                title: 'A service calls into another project',
                detail: `${describe(dependent)} depends on ${describe(dependency)} in another project, which is not shared. Share it explicitly, or give this project its own.`,
            })
        }
    }

    for (const node of graph.nodes) {
        if (node.kind === 'domain') {
            const routes = graph.edges.some(
                (edge) => edge.kind === 'routes' && edge.from === node.id
            )
            if (!routes) {
                add({
                    id: `f:domain-empty:${node.id}`,
                    severity: 'warn',
                    nodeId: node.id,
                    title: 'A domain points nowhere',
                    detail: `${node.label} has no router sending traffic to a service.`,
                })
            } else if (node.status === 'motion') {
                add({
                    id: `f:domain-unverified:${node.id}`,
                    severity: 'warn',
                    nodeId: node.id,
                    title: 'A domain is routed but not verified',
                    detail: `${node.label} is waiting for its DNS record: visitors cannot reach it yet.`,
                })
            }
        }
        if (node.kind === 'preview') {
            const expires = node.meta.Expires
            if (expires && new Date(expires).getTime() < now.getTime()) {
                add({
                    id: `f:preview-expired:${node.id}`,
                    severity: 'warn',
                    nodeId: node.id,
                    title: 'A preview is past its time',
                    detail: `${node.label} should have been destroyed at ${expires}.`,
                })
            }
        }
        if (node.kind === 'tool' && node.status === 'idle') {
            const attached = graph.edges.some(
                (edge) => edge.kind === 'tool' && edge.from === node.id
            )
            if (!attached)
                add({
                    id: `f:tool-orphan:${node.id}`,
                    severity: 'info',
                    nodeId: node.id,
                    title: 'A tool has no target',
                    detail: `${node.label} is not attached to any service.`,
                })
        }
        if (
            (node.id.startsWith('svc:') || node.id.startsWith('treesvc:')) &&
            node.scope === 'project' &&
            node.status === 'idle'
        ) {
            add({
                id: `f:undeployed:${node.id}`,
                severity: 'info',
                nodeId: node.id,
                title: 'A service is not deployed',
                detail: `${node.label} exists but runs in no environment.`,
            })
        }
        if (
            (node.status === 'fault' || node.status === 'idle') &&
            ['service', 'database', 'worker', 'platform'].includes(node.kind)
        ) {
            const affected = blastRadius(graph, node.id).ordered.filter(
                (other) => other.kind !== 'router' && other.kind !== 'lb'
            )
            if (node.status === 'fault' && affected.length > 0) {
                add({
                    id: `f:down-impact:${node.id}`,
                    severity: 'danger',
                    nodeId: node.id,
                    title: 'A failing service has dependents',
                    detail: `${node.label} is failing and ${String(affected.length)} ${affected.length === 1 ? 'thing depends' : 'things depend'} on it: ${affected
                        .slice(0, 4)
                        .map((other) => other.label)
                        .join(', ')}${affected.length > 4 ? ' and more' : ''}.`,
                })
            }
            if (
                node.status === 'idle' &&
                node.envKind === 'production' &&
                affected.some((other) => other.kind === 'domain')
            ) {
                add({
                    id: `f:prod-idle:${node.id}`,
                    severity: 'danger',
                    nodeId: node.id,
                    title: 'A production service is stopped but still routed',
                    detail: `${node.label} has no running replica and a domain still points at it.`,
                })
            }
        }
    }

    const rank = { danger: 0, warn: 1, info: 2 } as const
    return findings.sort(
        (a, b) =>
            rank[a.severity] - rank[b.severity] ||
            a.title.localeCompare(b.title) ||
            a.id.localeCompare(b.id)
    )
}

export function countBySeverity(
    findings: readonly InfraFinding[]
): Record<FindingSeverity, number> {
    const out: Record<FindingSeverity, number> = { danger: 0, warn: 0, info: 0 }
    for (const finding of findings) out[finding.severity] += 1
    return out
}

/** For the edge list: whether an edge deserves a warning colour. */
export function edgeRisk(
    edge: InfraEdge,
    graph: InfraGraph
): FindingSeverity | null {
    const found = infraFindings(graph).find(
        (finding) => finding.edgeId === edge.id
    )
    return found ? found.severity : null
}
