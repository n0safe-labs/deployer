import { oc } from '@orpc/contract'

import { runtimeMetaDeploymentContract } from './deployment'
import { runtimeInfoContract } from './info'
import { runtimeWhoamiContract } from './whoami'

/**
 * The runtime's meta surface.
 *
 * The procedures already carry their `/v1` paths; a router-level
 * `openapi({ prefix })` would duplicate that segment, so composition adds none.
 */
export const runtimeMetaContract = oc.router({
    info: runtimeInfoContract,
    whoami: runtimeWhoamiContract,
    deployment: runtimeMetaDeploymentContract,
})

export type RuntimeMetaContract = typeof runtimeMetaContract

export * from './deployment'
export * from './info'
export * from './protocol'
export * from './whoami'
