'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { environmentsMatrixEndpoints } from './endpoints'

/**
 * Every matrix write answers with the refreshed view, and only the read
 * is cached — so a successful write invalidates just that read. There is
 * no optimistic equality: the panel re-renders from the server's next
 * answer, never from a locally patched cell.
 */
export const environmentsMatrixInvalidations = defineInvalidations(
    environmentsMatrixEndpoints,
    {
        setDefault: ({ keys }) => [keys.get()],
        setOverride: ({ keys }) => [keys.get()],
        clearOverride: ({ keys }) => [keys.get()],
    }
)
