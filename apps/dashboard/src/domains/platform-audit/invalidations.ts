'use client'

import type { QueryKey } from '@tanstack/react-query'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import {
    platformAuditEndpoints,
    type PlatformAuditEndpoints,
} from './endpoints'

/**
 * Every platform-audit read. The old scope was the whole `audit` namespace
 * (`orpc.audit.key()`).
 *
 * `verify`, `export` and `evidenceVerify` deliberately have NO entry: they
 * are button-triggered reads that never invalidated anything.
 */
const auditQueryKeys = (keys: PlatformAuditEndpoints): QueryKey[] => [
    keys.list.key(),
    keys.retention.key(),
    keys.retentionPolicies.key(),
    keys.holds.key(),
    keys.evidenceList.key(),
    keys.dsarList.key(),
    keys.dsarGet.key(),
]

export const platformAuditInvalidations = defineInvalidations(
    platformAuditEndpoints,
    {
        retentionUpdate: ({ keys }) => auditQueryKeys(keys),
        retentionEnforce: ({ keys }) => auditQueryKeys(keys),
        retentionEnforceAll: ({ keys }) => auditQueryKeys(keys),
        holdCreate: ({ keys }) => auditQueryKeys(keys),
        holdApprove: ({ keys }) => auditQueryKeys(keys),
        holdReject: ({ keys }) => auditQueryKeys(keys),
        holdRelease: ({ keys }) => auditQueryKeys(keys),
        evidenceGenerate: ({ keys }) => auditQueryKeys(keys),
        dsarExport: ({ keys }) => auditQueryKeys(keys),
        dsarErasure: ({ keys }) => auditQueryKeys(keys),
    }
)
