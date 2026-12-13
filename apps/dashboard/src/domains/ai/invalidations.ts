'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { aiEndpoints, type AiEndpoints } from './endpoints'

/** Every AI read; the old scope was the whole `ai` namespace (`aiOrpc.key()`). */
type AiQueryKeyFactories = Pick<
    { [K in keyof AiEndpoints]: () => QueryKey },
    'status' | 'usage' | 'suggestions'
>

const aiQueryKeys = (keys: AiQueryKeyFactories): QueryKey[] => [
    keys.status(),
    keys.usage(),
    keys.suggestions(),
]

export const aiInvalidations = defineInvalidations(aiEndpoints, {
    suggest: ({ keys }) => aiQueryKeys(keys),
    controlSet: ({ keys }) => aiQueryKeys(keys),
})
