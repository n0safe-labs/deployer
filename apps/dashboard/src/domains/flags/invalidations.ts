'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { flagsEndpoints, type FlagsEndpoints } from './endpoints'

/** Every flag read; the old scope was the whole flat `flagsOrpc.key()`. */
type FlagsQueryKeyFactories = Pick<
    { [K in keyof FlagsEndpoints]: () => QueryKey },
    'list' | 'get' | 'events' | 'schedules' | 'listDue' | 'listDelegations'
>

const flagsQueryKeys = (keys: FlagsQueryKeyFactories): QueryKey[] => [
    keys.list(),
    keys.get(),
    keys.events(),
    keys.schedules(),
    keys.listDue(),
    keys.listDelegations(),
]

/**
 * Any flag write moves every flag read. `evaluate` deliberately has NO
 * entry: it writes nothing and the preview panel renders its own answer.
 */
export const flagsInvalidations = defineInvalidations(flagsEndpoints, {
    create: ({ keys }) => flagsQueryKeys(keys),
    update: ({ keys }) => flagsQueryKeys(keys),
    delete: ({ keys }) => flagsQueryKeys(keys),
    schedule: ({ keys }) => flagsQueryKeys(keys),
    approve: ({ keys }) => flagsQueryKeys(keys),
    reject: ({ keys }) => flagsQueryKeys(keys),
    cancel: ({ keys }) => flagsQueryKeys(keys),
    createDelegation: ({ keys }) => flagsQueryKeys(keys),
    revokeDelegation: ({ keys }) => flagsQueryKeys(keys),
})
