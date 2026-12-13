'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { logDrainsEndpoints, type LogDrainsEndpoints } from './endpoints'

/**
 * The drain list and its delivery ledger. The old scope was the whole
 * `logDrains` namespace (`orpc.logDrains.key()`); these are its only reads.
 */
const logDrainQueryKeys = (keys: LogDrainsEndpoints): QueryKey[] => [
    keys.list.key(),
    keys.deliveries.key(),
]

export const logDrainsInvalidations = defineInvalidations(logDrainsEndpoints, {
    create: ({ keys }) => logDrainQueryKeys(keys),
    update: ({ keys }) => logDrainQueryKeys(keys),
    delete: ({ keys }) => logDrainQueryKeys(keys),
    test: ({ keys }) => logDrainQueryKeys(keys),
})
