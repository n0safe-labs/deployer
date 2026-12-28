import { oc } from '@orpc/contract'

import { runtimeFlagsEvaluateContract } from './flags'

export const runtimeFlagsContract = oc.router({
    evaluate: runtimeFlagsEvaluateContract,
})

export type RuntimeFlagsContract = typeof runtimeFlagsContract

export * from './flags'
