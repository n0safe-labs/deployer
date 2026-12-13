import type { InboxItem } from '@deployer/bff-contracts'

import { approvalIdOf } from '../../attention/approval-id'
import { attentionTargetOf } from '../../attention/attention-target'

// Kept as a re-export so existing importers of this module keep working.
export { approvalIdOf }

/**
 * Where a non-approval row lands.
 *
 * The v2 families store a dashboard route already; the six derived families still
 * carry the previous app's hrefs, and the generic translation loses a node id and
 * points admissions at the fleet root. The one function in `attention/` owns both
 * branches so the Board-facing service and the inbox cannot drift.
 */
export function inboxTargetOf(item: {
    readonly kind: string
    readonly id: string
    readonly href: string
}): string {
    return attentionTargetOf(item)
}

/**
 * One attention row as the Inbox screen renders it.
 *
 * An approval row opens its decision sheet in the inbox itself; every other row links to the
 * dashboard screen that owns the condition. A blocking row is not quietable: the attention
 * service refuses to hide it, so the row says so up front.
 */
export function toInboxItem(item: {
    readonly id: string
    readonly fingerprint: string
    readonly kind: InboxItem['kind']
    readonly severity: InboxItem['severity']
    readonly title: string
    readonly detail: string
    readonly href: string
    readonly owner: InboxItem['owner']
    readonly createdAt: string
    readonly seenAt: string | null
    readonly snoozedUntil: string | null
}): InboxItem {
    const approvalId = approvalIdOf(item)
    return {
        ...item,
        to:
            approvalId === null
                ? inboxTargetOf(item)
                : `/inbox?approval=${encodeURIComponent(approvalId)}`,
        approvalId,
        quietable: item.severity !== 'blocking',
    }
}

/**
 * The failed sources among `sections`, restricted to the names the contract knows.
 *
 * Filtering by an allow-list (instead of casting) means a source the screen has no word for can
 * never leak a name into a typed enum.
 */
export function failedSources<T extends string>(
    sections: readonly { readonly name: string; readonly ok: boolean }[],
    known: readonly T[]
): T[] {
    return known.filter((name) =>
        sections.some((section) => section.name === name && !section.ok)
    )
}
