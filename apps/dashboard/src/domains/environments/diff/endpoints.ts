'use client'

import { environmentDiffOrpc } from './client'

/**
 * Flat aliases for every `environmentsDiff.*` procedure the diff panel
 * calls: the one divergence read
 * (`GET /projects/{projectId}/environments/diff?leftId=&rightId=`). The
 * domain reads its own contract through `./client` (the search precedent),
 * so the aliases come from that client, not the shared `orpc` utils.
 */
export const environmentDiffEndpoints = {
    diff: environmentDiffOrpc.diff,
} as const

export type EnvironmentDiffEndpoints = typeof environmentDiffEndpoints
