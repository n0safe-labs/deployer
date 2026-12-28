import { oc } from '@orpc/contract'

import { runtimeLogsQueryContract, runtimeLogsStreamContract } from './logs'

// `query` and `stream` share a router (and the same line schema) because the
// console merges a history tail and a followed stream into one view: a second
// line shape would fork the renderer. Two procedures keep the read a bounded
// page and the follow an iterator.
export const runtimeLogsContract = oc.router({
    query: runtimeLogsQueryContract,
    stream: runtimeLogsStreamContract,
})

export type RuntimeLogsContract = typeof runtimeLogsContract

export * from './logs'
