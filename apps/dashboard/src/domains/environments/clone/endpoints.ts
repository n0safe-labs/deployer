'use client'

import { environmentCloneOrpc } from './client'

/**
 * Flat aliases for every `environmentsClone.*` procedure the clone panel
 * calls: the one include-flag clone
 * (`POST /projects/{projectId}/environments/{environmentId}/clone-manifest`).
 * The domain reads its own contract through `./client` (the search
 * precedent), so the aliases come from that client, not the shared `orpc`
 * utils.
 */
export const environmentCloneEndpoints = {
    cloneManifest: environmentCloneOrpc.cloneManifest,
} as const

export type EnvironmentCloneEndpoints = typeof environmentCloneEndpoints
