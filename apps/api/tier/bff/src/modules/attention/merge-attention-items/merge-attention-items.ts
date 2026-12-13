import type { AttentionItem } from '@deployer/bff-contracts'

import {
    accessReviewFingerprint,
    deliveryFailureFingerprint,
    incidentFingerprint,
} from '../attention-fingerprints/attention-fingerprints'

import type {
    AccessReviewSignal,
    AttentionSeverity,
    AttentionSharedWrite,
    DeliveryFailureSignal,
    FailedDeliveryRow,
} from '../attention-item.model'

/** How far back a failed delivery stays an open inbox row. */
export const DELIVERY_FAILURE_WINDOW_MS = 24 * 60 * 60 * 1000

/**
 * One open incident, already shaped by the incident read model.
 *
 * ── WHY THE SERVICE PRE-RENDERS THE COPY ────────────────────────────────────
 * The incident ledger owns severity and title (its registry event definition),
 * and this merge must stay a pure fold over values. Passing the finished title
 * keeps the merge free of the incident model and of a second copy of that rule.
 */
export type IncidentAttentionSignal = {
    readonly id: string
    readonly title: string
    readonly detail: string
    readonly severity: AttentionSeverity
    readonly href: string
    /** The incident's `resourceKey`: the condition stays one row across outages. */
    readonly sourceId: string
    readonly serviceId: string | null
    readonly firstSeenAt: string
}

export type AttentionMergeInput = {
    /** The six families the derivation already produced. */
    readonly derived: readonly AttentionItem[]
    readonly incidents: readonly IncidentAttentionSignal[]
    readonly accessReviews: readonly AccessReviewSignal[]
    /** Raw failed attempts; this file folds them per channel/resource. */
    readonly deliveries: readonly FailedDeliveryRow[]
}

const SEVERITY_RANK: Record<AttentionSeverity, number> = {
    blocking: 0,
    action: 1,
}

const iso = (value: string): string => new Date(value).toISOString()

/**
 * The source's own id for one of the six derived families.
 *
 * The derivation prefixes its row ids with the kind (`deployment:<serviceId>`,
 * `node:<nodeId>`), so the suffix is the identity the source uses. Mesh rows keep
 * their whole id: their "source" is the door or the interface, not one id.
 */
function derivedSourceId(item: AttentionItem): string {
    const separator = item.id.indexOf(':')
    return separator === -1 ? item.id : item.id.slice(separator + 1)
}

/**
 * One derived row as a persisted shared condition.
 *
 * ── WHY `firstSeenAt` COMES FROM THE ROW AND NOT FROM `now` ────────────────
 * Approval, admission and deployment rows carry their own creation time; edge and
 * mesh rows carry the process's first observation of the generation. Replacing it
 * with `now` would reset the age of every condition on every read.
 */
function derivedRow(item: AttentionItem, now: Date): AttentionSharedWrite {
    const sourceId = derivedSourceId(item)
    const serviceId = item.kind === 'deployment' ? sourceId : null
    return {
        conditionId: item.id,
        fingerprint: item.fingerprint,
        kind: item.kind,
        sourceType: item.kind,
        sourceId,
        projectId: null,
        serviceId,
        severity: item.severity,
        title: item.title,
        detail: item.detail,
        href: item.href,
        ownerCapability: item.owner.capability,
        firstSeenAt: iso(item.createdAt),
        lastSeenAt: now.toISOString(),
        resolvedAt: null,
    }
}

function incidentRow(
    signal: IncidentAttentionSignal,
    now: Date
): AttentionSharedWrite {
    return {
        conditionId: `incident:${signal.sourceId}`,
        fingerprint: incidentFingerprint(signal.id),
        kind: 'incident',
        sourceType: 'incident',
        sourceId: signal.sourceId,
        projectId: null,
        serviceId: signal.serviceId,
        severity: signal.severity,
        title: signal.title,
        detail: signal.detail,
        href: signal.href,
        ownerCapability: 'audit:read',
        firstSeenAt: iso(signal.firstSeenAt),
        lastSeenAt: now.toISOString(),
        resolvedAt: null,
    }
}

function accessReviewRow(
    signal: AccessReviewSignal,
    now: Date
): AttentionSharedWrite {
    const overdue =
        signal.dueAt !== null && Date.parse(signal.dueAt) <= now.getTime()
    const remaining = `${String(signal.pending)} of ${String(signal.total)} grants still need a decision`
    return {
        conditionId: `access_review:${signal.campaignId}`,
        fingerprint: accessReviewFingerprint(signal.campaignId, signal.pending),
        kind: 'access_review',
        sourceType: 'access_review',
        sourceId: signal.campaignId,
        projectId: null,
        serviceId: null,
        severity: overdue ? 'blocking' : 'action',
        title: overdue
            ? `${signal.name} — access review overdue`
            : `${signal.name} — access review open`,
        detail:
            signal.dueAt === null
                ? `${remaining}.`
                : `${remaining} · due ${signal.dueAt}.`,
        href: `/access/review?review=${encodeURIComponent(signal.campaignId)}`,
        ownerCapability: 'audit:export',
        firstSeenAt: now.toISOString(),
        lastSeenAt: now.toISOString(),
        resolvedAt: null,
    }
}

function deliveryRow(
    signal: DeliveryFailureSignal,
    now: Date
): AttentionSharedWrite {
    const channel = signal.channelName ?? 'Notification channel'
    return {
        conditionId: `delivery_failure:${signal.channelId}:${signal.resourceKey ?? 'unknown'}`,
        fingerprint: deliveryFailureFingerprint(
            signal.channelId,
            signal.resourceKey,
            signal.lastFailedAt
        ),
        kind: 'delivery_failure',
        sourceType: 'delivery_failure',
        sourceId: signal.channelId,
        projectId: null,
        serviceId: signal.serviceId,
        severity: 'action',
        title: `${channel} — notification delivery failing`,
        detail:
            signal.lastError === null
                ? `${String(signal.failures)} failed ${signal.failures === 1 ? 'delivery' : 'deliveries'}.`
                : `${String(signal.failures)} failed ${signal.failures === 1 ? 'delivery' : 'deliveries'} · ${signal.lastError}`,
        href: '/settings/integrations/deliveries',
        ownerCapability: 'push:stats',
        firstSeenAt: iso(signal.lastFailedAt),
        lastSeenAt: now.toISOString(),
        resolvedAt: null,
    }
}

/**
 * Fold the attempts into one signal per channel and resource.
 *
 * ── WHY THE GROUP IS PER CHANNEL *AND* RESOURCE ────────────────────────────
 * A channel that cannot reach its endpoint fails for every incident; the operator
 * needs one row per broken destination, not one per event. The latest attempt is
 * the generation, so a redelivery of the same failure keeps the row quiet while a
 * new failure after the window moves it.
 */
export function groupDeliveryFailures(
    rows: readonly FailedDeliveryRow[]
): DeliveryFailureSignal[] {
    const grouped = new Map<string, DeliveryFailureSignal>()
    for (const row of rows) {
        const key = `${row.channelId}\u0000${row.resourceKey ?? ''}`
        const current = grouped.get(key)
        if (current === undefined) {
            const serviceId = row.resourceKey?.startsWith('service:')
                ? row.resourceKey.slice('service:'.length)
                : null
            grouped.set(key, {
                channelId: row.channelId,
                channelName: row.channelName,
                resourceKey: row.resourceKey,
                serviceId,
                failures: 1,
                lastFailedAt: row.createdAt,
                lastError: row.error,
            })
            continue
        }
        const newer =
            Date.parse(row.createdAt) >= Date.parse(current.lastFailedAt)
        grouped.set(key, {
            ...current,
            failures: current.failures + 1,
            lastFailedAt: newer ? row.createdAt : current.lastFailedAt,
            lastError: newer ? row.error : current.lastError,
        })
    }
    return [...grouped.values()]
}

/**
 * Merge the four persisted families with the six derived ones into one queue.
 *
 * ── WHY ONE MAP AND ONE SORT ────────────────────────────────────────────────
 * The same fact can arrive from two places (a deployment failure the derivation
 * saw and the outbox consumer persisted). The fingerprint is the evidence, so the
 * map keeps one row per fact — and because the per-user state is keyed by the same
 * fingerprint, the collision cannot produce a row the dismissal fails to match.
 *
 * The ordering is the queue's promise: a blocking row before an action row, and
 * within a level the oldest first, so the thing that has waited longest is on top.
 */
export function mergeAttentionItems(
    input: AttentionMergeInput,
    now: Date = new Date()
): AttentionSharedWrite[] {
    const items = new Map<string, AttentionSharedWrite>()
    const add = (row: AttentionSharedWrite): void => {
        if (!items.has(row.fingerprint)) items.set(row.fingerprint, row)
    }

    for (const item of input.derived) add(derivedRow(item, now))
    for (const signal of input.incidents) add(incidentRow(signal, now))
    for (const signal of input.accessReviews) add(accessReviewRow(signal, now))
    for (const signal of groupDeliveryFailures(input.deliveries)) {
        add(deliveryRow(signal, now))
    }

    return [...items.values()].sort(
        (a, b) =>
            SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
            Date.parse(a.firstSeenAt) - Date.parse(b.firstSeenAt)
    )
}
