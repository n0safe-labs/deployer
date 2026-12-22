'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { configRepoEndpoints, type ConfigRepoEndpoints } from './endpoints'

/**
 * Mutations invalidate the tenant's connection list, status and ledger. Plan,
 * drift and publish preview are explicit reads and invalidate nothing; their
 * answers are shown in place until the operator requests a fresh one.
 */
type ConfigRepoQueryKeyFactories = Pick<
    { [K in keyof ConfigRepoEndpoints]: { (): QueryKey; key(): QueryKey } },
    'connections' | 'status' | 'history'
>

const reads = (keys: ConfigRepoQueryKeyFactories): QueryKey[] => [
    keys.connections(),
    keys.status(),
    keys.history(),
]

export const configRepoInvalidations = defineInvalidations(
    configRepoEndpoints,
    {
        connect: ({ keys }) => reads(keys),
        disconnect: ({ keys }) => reads(keys),
        apply: ({ keys }) => reads(keys),
        rollback: ({ keys }) => reads(keys),
        sync: ({ keys }) => reads(keys),
        publish: ({ keys }) => reads(keys),
    }
)
