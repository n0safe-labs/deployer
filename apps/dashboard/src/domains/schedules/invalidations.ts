'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { schedulesEndpoints } from './endpoints'

/**
 * Every schedule write invalidates the list and every run-history read
 * beneath it: the broad `services.schedules` router key from the
 * previous `ALL` set, kept verbatim alongside the list procedure's own
 * key. The read-like `validate` mutation invalidated nothing and has
 * no entry here.
 */
export const schedulesInvalidations = defineInvalidations(schedulesEndpoints, {
    pause: ({ keys }) => [keys.list(), orpc.services.schedules.key()],
    resume: ({ keys }) => [keys.list(), orpc.services.schedules.key()],
    create: ({ keys }) => [keys.list(), orpc.services.schedules.key()],
    update: ({ keys }) => [keys.list(), orpc.services.schedules.key()],
    remove: ({ keys }) => [keys.list(), orpc.services.schedules.key()],
    runNow: ({ keys }) => [keys.list(), orpc.services.schedules.key()],
    executorConfigure: () => [orpc.scheduleExecutors.key()],
    executorUpdate: () => [orpc.scheduleExecutors.key()],
    executorSuspend: () => [orpc.scheduleExecutors.key()],
    executorResume: () => [orpc.scheduleExecutors.key()],
    executorTrigger: () => [orpc.scheduleExecutors.key()],
    executorSync: () => [orpc.scheduleExecutors.key()],
    executorDelete: () => [orpc.scheduleExecutors.key()],
})
