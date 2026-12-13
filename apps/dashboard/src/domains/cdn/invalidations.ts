'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { cdnEndpoints } from './endpoints'

/**
 * A saved configuration moves both the list and the provider-configured
 * status (the old `onSuccess` invalidated list + status on top of the
 * list-scope declarative entry). A delete only ever invalidated the list.
 * A purge attempt before it returns writes a ledger row, so the list and
 * the purge ledger both go stale.
 */
export const cdnInvalidations = defineInvalidations(cdnEndpoints, {
    create: ({ keys }) => [keys.list(), keys.status()],
    update: ({ keys }) => [keys.list(), keys.status()],
    delete: ({ keys }) => [keys.list()],
    purge: ({ keys }) => [keys.list(), keys.purges()],
})
