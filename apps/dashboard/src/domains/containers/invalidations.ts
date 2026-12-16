'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { containersEndpoints, type ContainersEndpoints } from './endpoints'

/** Every cached container read; the old scope was the whole `containers` namespace. */
type ContainersQueryKeyFactories = Pick<
    { [K in keyof ContainersEndpoints]: () => QueryKey },
    'detail' | 'processes' | 'files' | 'fileRead'
>

const containersQueryKeys = (keys: ContainersQueryKeyFactories): QueryKey[] => [
    keys.detail(),
    keys.processes(),
    keys.files(),
    keys.fileRead(),
]

/**
 * A file write, delete or folder creation moves every cached container
 * read. The terminal open/input/close procedures deliberately have NO
 * entry: they are imperative stream plumbing in the terminal hook, not
 * cache writes.
 */
export const containersInvalidations = defineInvalidations(
    containersEndpoints,
    {
        fileWrite: ({ keys }) => containersQueryKeys(keys),
        fileDelete: ({ keys }) => containersQueryKeys(keys),
        fileCreateDirectory: ({ keys }) => containersQueryKeys(keys),
        processSignal: ({ keys }) => [keys.processes()],
    }
)
