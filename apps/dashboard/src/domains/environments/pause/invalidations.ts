'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { servicesEndpoints } from '@/domains/services/endpoints'

import { environmentsPauseEndpoints } from './endpoints'

/**
 * A pause or resume moves three reads: this environment's pause state, the
 * service-environments list the panel (and the deploy surfaces) render
 * paused/active from, and the wider service/project reads that carry the
 * environment rows. Keys come from the flat endpoint leaves, plus the
 * central `services`/`projects` scopes the service page already reads.
 */
export const environmentsPauseInvalidations = defineInvalidations(
    environmentsPauseEndpoints,
    {
        pause: ({ keys }) => [
            keys.getState(),
            servicesEndpoints.environments.key(),
            orpc.services.key(),
            orpc.projects.key(),
        ],
        resume: ({ keys }) => [
            keys.getState(),
            servicesEndpoints.environments.key(),
            orpc.services.key(),
            orpc.projects.key(),
        ],
    }
)
