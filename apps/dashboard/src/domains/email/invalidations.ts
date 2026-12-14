'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { emailEndpoints } from './endpoints'

/**
 * Both writes move the settings read: an update replaces it, and a test
 * send stamps the last-delivery fact onto it. This replaces the screen's
 * hand-rolled `['email', 'settings']` key, which nothing outside this
 * domain referenced.
 */
export const emailInvalidations = defineInvalidations(emailEndpoints, {
    update: ({ keys }) => [keys.status()],
    test: ({ keys }) => [keys.status()],
})
