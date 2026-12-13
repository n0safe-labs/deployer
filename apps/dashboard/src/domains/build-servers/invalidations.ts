'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/invalidation'

import {
    buildServersEndpoints,
    type BuildServersEndpoints,
} from './endpoints'

/** The saved server and its live status; the old scope was `orpc.buildServers.key()`. */
type BuildServerQueryKeyFactories = Pick<
    { [K in keyof BuildServersEndpoints]: () => QueryKey },
    'get' | 'status'
>

const buildServerQueryKeys = (
    keys: BuildServerQueryKeyFactories
): QueryKey[] => [
    keys.get(),
    keys.status(),
]

export const buildServersInvalidations = defineInvalidations(
    buildServersEndpoints,
    {
        update: ({ keys }) => buildServerQueryKeys(keys),
        test: ({ keys }) => buildServerQueryKeys(keys),
    }
)
