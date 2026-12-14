'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { workloadIdentityEndpoints } from './endpoints'

/**
 * The full original `invalidate:` set per write, preserved exactly. Every
 * mutation invalidated the one `SCOPE = [orpc.workloadIdentity.key()]`, so
 * each entry keeps that verbatim namespace key alongside the list read's
 * own key (`keys.list()`), keeping the intermediate-namespace breadth.
 */
export const workloadIdentityInvalidations = defineInvalidations(
    workloadIdentityEndpoints,
    {
        create: ({ keys }) => [keys.list(), orpc.workloadIdentity.key()],
        update: ({ keys }) => [keys.list(), orpc.workloadIdentity.key()],
        revoke: ({ keys }) => [keys.list(), orpc.workloadIdentity.key()],
    }
)
