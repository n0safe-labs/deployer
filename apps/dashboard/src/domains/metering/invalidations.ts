'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { meteringEndpoints } from './endpoints'

/** Saving a quota refetches the whole section (`orpc.metering.key()` scope). */
export const meteringInvalidations = defineInvalidations(meteringEndpoints, {
    quotaUpdate: ({ keys }) => [keys.get.key()],
})
