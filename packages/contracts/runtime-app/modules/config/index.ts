import { oc } from '@orpc/contract'

import { runtimeConfigGetContract } from './config'

export const runtimeConfigContract = oc.router({
    get: runtimeConfigGetContract,
})

export type RuntimeConfigContract = typeof runtimeConfigContract

export * from './config'
