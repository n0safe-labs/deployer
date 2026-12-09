import type { AttentionItem, NeedsYou } from '@deployer/bff-contracts'

import { approvalIdOf } from '../attention/approval-id'
import { toDashboardRoute } from '../dashboard-routes'

/**
 * One attention row as the Board's "needs you" card.
 *
 * An approval row opens its decision sheet in the inbox itself; every other row
 * links to the dashboard screen that owns the condition. `approvalId` carries
 * the request so the card can open the sheet without re-parsing `to`.
 */
export function toNeedsYou(item: AttentionItem): NeedsYou {
    const approvalId = approvalIdOf(item)
    return {
        id: item.id,
        title: item.title,
        detail: item.detail,
        severity: item.severity,
        kind: item.kind,
        approvalId,
        to:
            approvalId === null
                ? toDashboardRoute(item.href)
                : `/inbox?approval=${encodeURIComponent(approvalId)}`,
        createdAt: item.createdAt,
        seenAt: item.seenAt,
    }
}
