import type { AttentionItem, InboxItem } from '@deployer/bff-contracts'

import { approvalIdOf } from '../attention/approval-id'
import { toDashboardRoute } from '../dashboard-routes'

// Kept as a re-export so existing importers of this module keep working.
export { approvalIdOf }

/**
 * One attention row as the Inbox screen renders it.
 *
 * An approval row opens its decision sheet in the inbox itself; every other row links to the
 * dashboard screen that owns the condition. A blocking row is not quietable: the attention
 * service refuses to hide it, so the row says so up front.
 */
export function toInboxItem(item: AttentionItem): InboxItem {
    const approvalId = approvalIdOf(item)
    return {
        ...item,
        to:
            approvalId === null
                ? toDashboardRoute(item.href)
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
