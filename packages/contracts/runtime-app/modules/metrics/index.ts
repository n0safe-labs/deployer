import { oc } from '@orpc/contract'

import { runtimeMetricsSnapshotContract } from './metrics'

// One read for now. Kept as a router so a `stream` can sit beside it later
// without every consumer re-composing `runtimeMetricsContract`.
export const runtimeMetricsContract = oc.router({
    snapshot: runtimeMetricsSnapshotContract,
})

export type RuntimeMetricsContract = typeof runtimeMetricsContract

export * from './metrics'
