'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { auditStreamEndpoints, type AuditStreamEndpoints } from './endpoints'

/** Every audit-stream read; filtered keys share the same base prefixes. */
const auditStreamQueryKeys = (keys: AuditStreamEndpoints): QueryKey[] => [
    keys.list.key(),
    keys.get.key(),
    keys.status.key(),
    keys.deliveries.key(),
]

export const auditStreamInvalidations = defineInvalidations(
    auditStreamEndpoints,
    {
        create: ({ keys }) => auditStreamQueryKeys(keys),
        update: ({ keys }) => auditStreamQueryKeys(keys),
        enable: ({ keys }) => auditStreamQueryKeys(keys),
        disable: ({ keys }) => auditStreamQueryKeys(keys),
        delete: ({ keys }) => auditStreamQueryKeys(keys),
        test: ({ keys }) => auditStreamQueryKeys(keys),
        rotateCredential: ({ keys }) => auditStreamQueryKeys(keys),
    }
)
