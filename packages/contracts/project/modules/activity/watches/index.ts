import { oc } from '@orpc/contract'

import { watchesListContract } from './list'
import { watchesUnwatchContract } from './unwatch'
import { watchesWatchContract } from './watch'

/** The caller's watch subscriptions; see `../shared` for the triple rules. */
export const watchesContract = oc.router({
    list: watchesListContract,
    watch: watchesWatchContract,
    unwatch: watchesUnwatchContract,
})

export type WatchesContract = typeof watchesContract

export * from './list'
export * from './watch'
export * from './unwatch'
