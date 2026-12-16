import { oc } from '@orpc/contract'

import { runtimeListServicesContract } from './list'
import { runtimeResolveContract } from './resolve'
import { runtimeDiscoveryWaitContract } from './wait'

// The discovery module as one router. Consumers compose this with the other
// modules themselves; the package deliberately has no combined root router.
export const runtimeDiscoveryContract = oc.router({
    resolve: runtimeResolveContract,
    list: runtimeListServicesContract,
    wait: runtimeDiscoveryWaitContract,
})

export type RuntimeDiscoveryContract = typeof runtimeDiscoveryContract

export * from './list'
export * from './resolve'
export * from './service'
export * from './wait'
