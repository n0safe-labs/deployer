'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { backupsEndpoints, type BackupsEndpoints } from './endpoints'

/**
 * Every backups read (list, schedule, runs). The old scope was the whole
 * `backups` namespace; `updateSchedule` also named schedule and runs
 * explicitly, which the namespace already covered — one deduped set.
 * `download` writes nothing and deliberately has no entry.
 *
 * `copy` keeps its manual error-path invalidation in the hook: its
 * mutationFn throws on an unverified copy, which never reaches the
 * success path these entries run on.
 */
type BackupsQueryKeyFactories = Pick<
    { [K in keyof BackupsEndpoints]: () => QueryKey },
    'list' | 'schedule' | 'runs'
>

const backupsQueryKeys = (keys: BackupsQueryKeyFactories): QueryKey[] => [
    keys.list(),
    keys.schedule(),
    keys.runs(),
]

export const backupsInvalidations = defineInvalidations(backupsEndpoints, {
    updateSchedule: ({ keys }) => backupsQueryKeys(keys),
    create: ({ keys }) => backupsQueryKeys(keys),
    restore: ({ keys }) => backupsQueryKeys(keys),
    copy: ({ keys }) => backupsQueryKeys(keys),
    drill: ({ keys }) => backupsQueryKeys(keys),
    remove: ({ keys }) => backupsQueryKeys(keys),
})
