'use client'

import { orpc } from '@/lib/orpc'

/**
 * The console node's two cross-domain reads, flat by operation.
 *
 * This domain owns no procedures of its own: the node identity comes from
 * the fleet inventory (`fleet.overview`) and the node's own settings
 * (`settings.nodeGet`). Both are aliased here so the header hook reads
 * through the trio like every other screen; there are no writes, hence
 * no invalidations module.
 */
export const consoleNodeEndpoints = {
    fleetOverview: orpc.fleet.overview,
    nodeGet: orpc.settings.nodeGet,
} as const

export type ConsoleNodeEndpoints = typeof consoleNodeEndpoints
