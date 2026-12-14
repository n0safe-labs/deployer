'use client'

import { environmentsMatrixOrpc } from './client'

/**
 * Flat aliases for every environment-matrix procedure the panel calls,
 * named by the operation each hook uses. The domain reads its own
 * contract through `./client` (the search precedent), so the aliases
 * come from that client, not the shared `orpc` utils.
 */
export const environmentsMatrixEndpoints = {
    get: environmentsMatrixOrpc.get,
    setDefault: environmentsMatrixOrpc.setDefault,
    setOverride: environmentsMatrixOrpc.setOverride,
    clearOverride: environmentsMatrixOrpc.clearOverride,
} as const

export type EnvironmentsMatrixEndpoints = typeof environmentsMatrixEndpoints
