import { oc } from '@orpc/contract'

import { activityListContract } from './list'
import { activityRecordContract } from './record'
import { watchesContract } from './watches'

/**
 * The activity router: the per-project feed, its internal writer, and the
 * watch subscriptions whose delivery fan-out keys off the feed write.
 * `record` is tier-to-tier only — the BFF does not forward it.
 */
export const activityContract = oc.router({
    list: activityListContract,
    record: activityRecordContract,
    watches: watchesContract,
})

export type ActivityContract = typeof activityContract

export * from './shared'
export * from './list'
export * from './record'
export * from './watches'
