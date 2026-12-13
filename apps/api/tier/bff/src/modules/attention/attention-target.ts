import type { InboxAttentionSource } from '@deployer/bff-contracts'

import { toDashboardRoute } from '../dashboard-routes'

const NODE_PREFIX = 'node:'

/**
 * Which read family a row belongs to.
 *
 * ── WHY THIS IS NOT `kind` ──────────────────────────────────────────────────
 * A filter answers "show me network trouble": the edge and mesh kinds both came
 * from the `ingress` read, and a service-down row came from the event outbox, not
 * from any fan-out leg. Keeping the two vocabularies separate means the filter
 * never has to know how a kind happens to be produced.
 */
const SOURCE_OF_KIND: Record<string, InboxAttentionSource> = {
    approval: 'approvals',
    admission: 'admissions',
    deployment: 'deployments',
    node: 'nodes',
    edge: 'ingress',
    mesh: 'ingress',
    incident: 'incidents',
    access_review: 'access_reviews',
    delivery_failure: 'deliveries',
    service: 'events',
    watch: 'attention',
}

export function attentionSourceOfKind(kind: string): InboxAttentionSource {
    return SOURCE_OF_KIND[kind] ?? 'attention'
}

/**
 * Where a stored row opens in the dashboard.
 *
 * ── WHY THE OLD KIND-SPECIFIC BRANCHES REMAIN ──────────────────────────────
 * The derivation still emits the previous app's hrefs for admissions, nodes and
 * the ingress (`/dashboard/nodes/<id>`), and the generic translation loses the
 * node id and points admissions at the fleet root. The newer families store a
 * v2 route already, so they are returned unchanged instead of being run through
 * the legacy translation (which would answer `/` for every one of them).
 */
export function attentionTargetOf(item: {
    readonly kind: string
    readonly id: string
    readonly href: string
}): string {
    if (item.kind === 'node' && item.id.startsWith(NODE_PREFIX)) {
        const nodeId = item.id.slice(NODE_PREFIX.length)
        if (nodeId !== '') {
            return `/fleet/nodes/${encodeURIComponent(nodeId)}`
        }
    }
    if (item.kind === 'admission') return '/fleet/admissions'
    if (item.kind === 'edge' || item.kind === 'mesh') return '/network'
    if (
        item.kind === 'incident' ||
        item.kind === 'access_review' ||
        item.kind === 'delivery_failure' ||
        item.kind === 'service'
    ) {
        return item.href
    }
    return toDashboardRoute(item.href)
}
