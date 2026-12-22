'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { stacksEndpoints, type StacksEndpoints } from './endpoints'

type StacksQueryKeyFactories = Pick<
    { [K in keyof StacksEndpoints]: () => QueryKey },
    'list' | 'get' | 'status' | 'logs' | 'operations'
>

const stackKeys = (keys: StacksQueryKeyFactories): QueryKey[] => [
    keys.list(),
    keys.get(),
    keys.status(),
    keys.logs(),
    keys.operations(),
]

/** Every mutation moves the cached stack reads; no polling invalidation is registered. */
export const stacksInvalidations = defineInvalidations(stacksEndpoints, {
    create: ({ keys }) => stackKeys(keys),
    adopt: ({ keys }) => stackKeys(keys),
    update: ({ keys }) => stackKeys(keys),
    up: ({ keys }) => stackKeys(keys),
    down: ({ keys }) => stackKeys(keys),
    redeploy: ({ keys }) => stackKeys(keys),
    gitSync: ({ keys }) => stackKeys(keys),
})
