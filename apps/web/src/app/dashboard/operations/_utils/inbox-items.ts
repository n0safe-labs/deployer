import type { AttentionItem } from '@deployer/bff-contracts'

import type { InboxKind } from '../_models/inbox-view'

const SEVERITY_RANK: Record<AttentionItem['severity'], number> = {
    blocking: 0,
    action: 1,
}

/**
 * Danger first, then oldest first (32:150). The server already orders the list;
 * sorting again after a client filter keeps that order explicit and stable.
 */
export function sortInboxItems(
    items: readonly AttentionItem[]
): AttentionItem[] {
    return [...items].sort(
        (a, b) =>
            SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
            Date.parse(a.createdAt) - Date.parse(b.createdAt)
    )
}

/** `all` is the absent filter, so the list is not copied for nothing. */
export function filterInboxItems(
    items: readonly AttentionItem[],
    kind: InboxKind
): readonly AttentionItem[] {
    return kind === 'all' ? items : items.filter((item) => item.kind === kind)
}

/** Sources that did not answer, so a partial read never reads as "empty". */
export function failedSections(
    sections: readonly { name: string; ok: boolean }[]
): string[] {
    return sections.filter((section) => !section.ok).map((s) => s.name)
}
