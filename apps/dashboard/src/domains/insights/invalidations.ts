'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { insightsEndpoints } from './endpoints'

/**
 * Promoting starts a real release in another environment, in the releases
 * domain. That domain owns the read set, so its namespace key is imported
 * explicitly (`orpc.releases.key()`), matching the list this hook carried
 * before (`[orpc.releases.key()]`).
 */
export const insightsInvalidations = defineInvalidations(insightsEndpoints, {
    promote: () => [orpc.releases.key()],
})
