'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { activityEndpoints } from './endpoints'

/**
 * A watch write refreshes the caller's subscription list wherever it
 * renders (the watch button, a project's watches list): one leaf key, so a
 * service watch flips the project page too. The feed itself is read-only
 * here — its rows are written by the owning services through the recorder,
 * never by the browser — so nothing invalidates it.
 */
export const activityInvalidations = defineInvalidations(activityEndpoints, {
    watch: ({ keys }) => [keys.watchesList()],
    unwatch: ({ keys }) => [keys.watchesList()],
})
