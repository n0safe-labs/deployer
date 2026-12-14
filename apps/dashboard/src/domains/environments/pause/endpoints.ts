'use client'

import { environmentsPauseOrpc } from './client'

/**
 * Flat aliases for every `environmentsPause.*` procedure the panel calls:
 * pause/resume a project environment and read its pause state. The domain
 * reads its own contract through `./client` (the search precedent), so the
 * aliases come from that client, not the shared `orpc` utils.
 */
export const environmentsPauseEndpoints = {
    pause: environmentsPauseOrpc.pause,
    resume: environmentsPauseOrpc.resume,
    getState: environmentsPauseOrpc.getState,
} as const

export type EnvironmentsPauseEndpoints = typeof environmentsPauseEndpoints
