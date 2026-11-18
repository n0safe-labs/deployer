import type { AttentionItem } from '@deployer/bff-contracts'

import {
    INBOX_FILTER_KINDS,
    type InboxFilterKind,
    type InboxKind,
    type InboxSort,
} from '../_models/inbox-view'

const SEVERITY_RANK: Record<AttentionItem['severity'], number> = {
    blocking: 0,
    action: 1,
}

const byAge = (a: AttentionItem, b: AttentionItem): number =>
    Date.parse(a.createdAt) - Date.parse(b.createdAt)

/**
 * The two orders the URL can ask for (`?sort=`).
 *
 * `severity` is the server's own order — blocking first, then oldest evidence —
 * restated here so a client filter cannot reorder the queue by accident. `age`
 * is the triage order: oldest unanswered request first, whatever its severity.
 */
export function sortInboxItems(
    items: readonly AttentionItem[],
    sort: InboxSort = 'severity'
): AttentionItem[] {
    return [...items].sort((a, b) =>
        sort === 'age'
            ? byAge(a, b)
            : SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
              byAge(a, b)
    )
}

/** `all` is the absent filter, so the list is not copied for nothing. */
export function filterInboxItems(
    items: readonly AttentionItem[],
    kind: InboxKind
): readonly AttentionItem[] {
    return kind === 'all' ? items : items.filter((item) => item.kind === kind)
}

/**
 * Rows whose closing capability this account actually holds.
 *
 * `owner.capability` is a catalog key on the wire, so the comparison is a string
 * membership test — never a cast to the capability union, which would claim the
 * server's payload is narrower than it is.
 */
export function onlyMine(
    items: readonly AttentionItem[],
    holds: (capability: string) => boolean
): readonly AttentionItem[] {
    return items.filter((item) => holds(item.owner.capability))
}

/** Per-kind counts of one pool, so a chip never claims a number the list lacks. */
export function countInboxItems(items: readonly AttentionItem[]): {
    all: number
    kinds: Record<InboxFilterKind, number>
} {
    const kinds = Object.fromEntries(
        INBOX_FILTER_KINDS.map((kind) => [kind, 0])
    ) as Record<InboxFilterKind, number>
    for (const item of items) kinds[item.kind] += 1
    return { all: items.length, kinds }
}

/** Rows this account has not seen since its last watermark write. */
export function unseenInboxItems(
    items: readonly AttentionItem[]
): readonly AttentionItem[] {
    return items.filter((item) => item.seenAt === null)
}

/** Sources that did not answer, so a partial read never reads as "empty". */
export function failedSections(
    sections: readonly { name: string; ok: boolean }[]
): string[] {
    return sections.filter((section) => !section.ok).map((s) => s.name)
}
