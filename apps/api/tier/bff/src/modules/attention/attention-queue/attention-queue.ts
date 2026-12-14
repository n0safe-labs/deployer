import type {
    InboxAttentionKind,
    InboxAttentionOwner,
    InboxAttentionSource,
    InboxFilter,
} from '@deployer/bff-contracts'

import { approvalIdOf } from '../approval-id'
import { attentionSourceOfKind, attentionTargetOf } from '../attention-target'

import type {
    AttentionQueueItem,
    AttentionRow,
    AttentionSeverity,
} from '../attention-item.model'

export type AttentionQueueFilter = {
    readonly state: InboxFilter
    readonly kind?: InboxAttentionKind | undefined
    readonly source?: InboxAttentionSource | undefined
    readonly severity?: AttentionSeverity | undefined
    /** Assignment lens; `mine` compares against `callerUserId`. */
    readonly owner?: InboxAttentionOwner | undefined
    readonly callerUserId?: string | undefined
}

const SEVERITY_RANK: Record<AttentionSeverity, number> = {
    blocking: 0,
    action: 1,
}

const isActiveSnooze = (snoozedUntil: string | null, now: Date): boolean =>
    snoozedUntil !== null && Date.parse(snoozedUntil) > now.getTime()

/** True when the row belongs to the view the person asked for. */
function matchesState(
    override: AttentionRow | null,
    state: InboxFilter,
    now: Date
): boolean {
    const dismissed = override?.dismissedAt ?? null
    if (state === 'dismissed') return dismissed !== null
    if (dismissed !== null) return false
    const snoozed = isActiveSnooze(override?.snoozedUntil ?? null, now)
    return state === 'snoozed' ? snoozed : !snoozed
}

function matchesFilter(
    item: AttentionQueueItem,
    filter: AttentionQueueFilter
): boolean {
    if (filter.kind !== undefined && item.kind !== filter.kind) return false
    if (filter.source !== undefined && item.source !== filter.source)
        return false
    if (filter.severity !== undefined && item.severity !== filter.severity) {
        return false
    }
    if (filter.owner === 'mine') {
        if (
            filter.callerUserId === undefined ||
            item.ownerUserId !== filter.callerUserId
        ) {
            return false
        }
    } else if (filter.owner === 'unassigned') {
        if (item.ownerUserId !== null) return false
    }
    return true
}

/**
 * One persisted row as the screen renders it.
 *
 * ── WHY THE VIEW IS BUILT FROM THE SHARED ROW PLUS THE OVERRIDE ────────────
 * The shared row is the live evidence; the override carries only one person's
 * seen/snooze/dismiss and the snapshot copied when it was written. Reading the
 * display from the shared row keeps a title correction visible, and falling back
 * to the override's copy is what lets a dismissed row render after the shared
 * condition has resolved and left the open list.
 */
export function toQueueItem(
    row: AttentionRow,
    override: AttentionRow | null,
    now: Date
): AttentionQueueItem {
    const snoozedUntil = override?.snoozedUntil ?? null
    const snoozeActive = isActiveSnooze(snoozedUntil, now)
    const approvalId = approvalIdOf({
        kind: row.kind,
        id: row.conditionId,
    })
    return {
        id: row.conditionId,
        fingerprint: row.fingerprint,
        kind: row.kind,
        severity: row.severity,
        title: row.title,
        detail: row.detail,
        href: row.href,
        owner: { capability: row.ownerCapability },
        createdAt: row.firstSeenAt,
        seenAt: override?.seenAt ?? null,
        snoozedUntil: snoozeActive ? snoozedUntil : null,
        // Owner comes from the primary row: the shared row's assignment is
        // authoritative; a personal row is its own primary row here. An
        // override's copied owner is a snapshot and never wins. Names stay
        // null here — the inbox service resolves them for the page.
        ownerUserId: row.ownerUserId,
        ownerName: null,
        snoozedByUserId: snoozeActive
            ? (override?.snoozedByUserId ?? null)
            : null,
        snoozedByName: null,
        snoozeReason: snoozeActive ? (override?.snoozeReason ?? null) : null,
        source: attentionSourceOfKind(row.kind),
        firstSeenAt: row.firstSeenAt,
        lastSeenAt: row.lastSeenAt,
        resolvedAt: row.resolvedAt,
        to:
            approvalId === null
                ? attentionTargetOf({
                      kind: row.kind,
                      id: row.conditionId,
                      href: row.href,
                  })
                : `/inbox?approval=${encodeURIComponent(approvalId)}`,
        approvalId,
        quietable: row.severity !== 'blocking',
        dismissedAt: override?.dismissedAt ?? null,
    }
}

/**
 * Apply one person's state and the screen's filters, then order the queue.
 *
 * ── WHY DISMISSED HISTORY COMES FROM THE OVERRIDE ROWS ─────────────────────
 * The open shared list intentionally excludes resolved conditions, but a person
 * who dismissed a row must still be able to find it. Their override row carries
 * the snapshot and the stable link, so those entries are rendered from it when no
 * open shared row has the same fingerprint.
 *
 * The order is the queue's promise: blocking before action, oldest first within a
 * level, so the fact that has waited longest is on top.
 */
export function selectAttentionRows(
    input: {
        readonly shared: readonly AttentionRow[]
        readonly userRows: readonly AttentionRow[]
    },
    filter: AttentionQueueFilter,
    now: Date = new Date()
): AttentionQueueItem[] {
    const overrides = new Map(
        input.userRows.map((row) => [row.fingerprint, row])
    )
    const sharedFingerprints = new Set(
        input.shared.map((row) => row.fingerprint)
    )

    const items: AttentionQueueItem[] = []
    for (const row of input.shared) {
        const override = overrides.get(row.fingerprint) ?? null
        if (!matchesState(override, filter.state, now)) continue
        const item = toQueueItem(row, override, now)
        if (matchesFilter(item, filter)) items.push(item)
    }

    if (filter.state === 'dismissed') {
        for (const override of input.userRows) {
            if (override.dismissedAt === null) continue
            if (sharedFingerprints.has(override.fingerprint)) continue
            const item = toQueueItem(override, override, now)
            if (matchesFilter(item, filter)) items.push(item)
        }
    }

    // Per-user rows that no shared condition owns — today the watch deliveries.
    // They are written with the user's own fingerprint and never as shared rows
    // (a personal watch must not leak to every operator), so the shared loop can
    // never see them; render them with themselves as their own override.
    if (filter.state === 'open' || filter.state === 'snoozed') {
        for (const row of input.userRows) {
            if (sharedFingerprints.has(row.fingerprint)) continue
            // The same server-clock state rule as the shared loop: a past
            // `snoozedUntil` is inactive (row is open again), an active one
            // hides it from open and shows it under snoozed.
            if (!matchesState(row, filter.state, now)) continue
            const item = toQueueItem(row, row, now)
            if (matchesFilter(item, filter)) items.push(item)
        }
    }

    return items.sort(
        (a, b) =>
            SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
            Date.parse(a.firstSeenAt) - Date.parse(b.firstSeenAt)
    )
}
