import { oc } from '@orpc/contract'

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
})

export type RuntimeMetaContract = typeof runtimeMetaContract

export * from './info'
export * from './protocol'
export * from './whoami'
