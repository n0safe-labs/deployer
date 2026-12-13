'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/invalidation'

import {
    dockerCleanupEndpoints,
    type DockerCleanupEndpoints,
} from './endpoints'

/** Every cleanup read; the old scope was the whole `dockerCleanup` namespace. */
type DockerCleanupQueryKeyFactories = Pick<
    { [K in keyof DockerCleanupEndpoints]: () => QueryKey },
    'policy' | 'status' | 'runs' | 'runDetail'
>

const dockerCleanupQueryKeys = (
    keys: DockerCleanupQueryKeyFactories
): QueryKey[] => [
    keys.policy(),
    keys.status(),
    keys.runs(),
    keys.runDetail(),
]

/** A policy save or a cleanup run moves the policy, the status and the run history together. */
export const dockerCleanupInvalidations = defineInvalidations(
    dockerCleanupEndpoints,
    {
        updatePolicy: ({ keys }) => dockerCleanupQueryKeys(keys),
        run: ({ keys }) => dockerCleanupQueryKeys(keys),
    }
)
