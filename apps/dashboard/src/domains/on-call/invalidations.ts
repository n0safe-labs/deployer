'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { onCallEndpoints } from './endpoints'

/**
 * The one overview read. The old scope was the whole `onCall` namespace
 * (`orpc.onCall.key()`); `overview` is its only read.
 */
export const onCallInvalidations = defineInvalidations(onCallEndpoints, {
    createSchedule: ({ keys }) => [keys.overview.key()],
    updateSchedule: ({ keys }) => [keys.overview.key()],
    deleteSchedule: ({ keys }) => [keys.overview.key()],
    createOverride: ({ keys }) => [keys.overview.key()],
    deleteOverride: ({ keys }) => [keys.overview.key()],
    createPolicy: ({ keys }) => [keys.overview.key()],
    updatePolicy: ({ keys }) => [keys.overview.key()],
    deletePolicy: ({ keys }) => [keys.overview.key()],
})
