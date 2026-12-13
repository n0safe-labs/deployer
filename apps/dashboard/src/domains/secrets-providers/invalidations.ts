'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { secretsProvidersEndpoints } from './endpoints'

/**
 * Every provider write refreshes the whole `secretsProviders` scope:
 * the broad router key from the previous `SCOPE` set, kept verbatim
 * alongside the list procedure's own key. The `test` write keeps its
 * scope invalidation (its health answer is stored state on the next
 * read). The read-like `keys` preview invalidated nothing and has no
 * entry here.
 */
export const secretsProvidersInvalidations = defineInvalidations(
    secretsProvidersEndpoints,
    {
        upsert: ({ keys }) => [keys.list(), orpc.secretsProviders.key()],
        delete: ({ keys }) => [keys.list(), orpc.secretsProviders.key()],
        test: ({ keys }) => [keys.list(), orpc.secretsProviders.key()],
        rotate: ({ keys }) => [keys.list(), orpc.secretsProviders.key()],
    }
)
