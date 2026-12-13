import type { FleetActivityItem } from '@deployer/bff-contracts'

import { mergeStreamItems } from '@/lib/query/stream-feed/stream-feed'

/** The live activity window the page keeps; engine events are what a person scans, not history. */
export const ACTIVITY_WINDOW = 500

/** Newest first, de-duplicated by id, so a reconnecting stream never repeats a row. */
export function mergeActivityItems(
    previous: readonly FleetActivityItem[],
    incoming: readonly FleetActivityItem[],
    limit = ACTIVITY_WINDOW
): FleetActivityItem[] {
    return mergeStreamItems(previous, incoming, {
        limit,
        at: (item) => item.occurredAt,
        order: 'newest-first',
    })
}
