'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import {
    heartbeatMonitorEndpoints,
    type HeartbeatMonitorEndpoints,
} from './endpoints'

type HeartbeatMonitorQueryKeyFactories = Pick<
    { [K in keyof HeartbeatMonitorEndpoints]: () => QueryKey },
    'list' | 'get' | 'history' | 'timeline' | 'status'
>

const monitorReads = (keys: HeartbeatMonitorQueryKeyFactories): QueryKey[] => [
    keys.list(),
    keys.get(),
    keys.history(),
    keys.timeline(),
    keys.status(),
]

export const heartbeatMonitorInvalidations = defineInvalidations(
    heartbeatMonitorEndpoints,
    {
        create: ({ keys }) => [keys.list(), keys.status()],
        update: ({ keys }) => monitorReads(keys),
        delete: ({ keys }) => monitorReads(keys),
        pause: ({ keys }) => monitorReads(keys),
        resume: ({ keys }) => monitorReads(keys),
        revoke: ({ keys }) => monitorReads(keys),
        rotateToken: ({ keys }) => monitorReads(keys),
    }
)
