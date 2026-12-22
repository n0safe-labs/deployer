'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { retentionEndpoints, type RetentionEndpoints } from './endpoints'

/**
 * Every policy/run mutation refreshes the whole retention namespace: policy
 * list, status/archive dependency and run ledger read the same server state.
 * Reads are explicit refresh-by-button; no polling keys are registered.
 */
type RetentionQueryKeyFactories = Pick<
    { [K in keyof RetentionEndpoints]: { (): QueryKey; key(): QueryKey } },
    'policiesList' | 'status' | 'runsList'
>

const reads = (keys: RetentionQueryKeyFactories): QueryKey[] => [
    keys.policiesList(),
    keys.status(),
    keys.runsList(),
]

export const retentionInvalidations = defineInvalidations(retentionEndpoints, {
    policiesUpsert: ({ keys }) => reads(keys),
    policiesDelete: ({ keys }) => reads(keys),
    enforce: ({ keys }) => reads(keys),
    dryRun: ({ keys }) => reads(keys),
})
