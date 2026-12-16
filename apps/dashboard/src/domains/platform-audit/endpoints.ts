'use client'

import { orpc } from '@/lib/orpc'

/**
 * The platform-audit domain's oRPC endpoints, flat-aliased. The nested
 * `audit.evidence.*` and `audit.dsar.*` procedures are flattened with an
 * `evidence` / `dsar` prefix.
 */
export const platformAuditEndpoints = {
    list: orpc.audit.list,
    verify: orpc.audit.verify,
    export: orpc.audit.export,
    retention: orpc.audit.retention,
    retentionPolicies: orpc.audit.retentionPolicies,
    retentionUpdate: orpc.audit.retentionUpdate,
    retentionEnforce: orpc.audit.retentionEnforce,
    retentionEnforceAll: orpc.audit.retentionEnforceAll,
    holds: orpc.audit.holds,
    holdCreate: orpc.audit.holdCreate,
    holdApprove: orpc.audit.holdApprove,
    holdReject: orpc.audit.holdReject,
    holdRelease: orpc.audit.holdRelease,
    evidenceList: orpc.audit.evidence.list,
    evidenceGenerate: orpc.audit.evidence.generate,
    evidenceVerify: orpc.audit.evidence.verify,
    dsarList: orpc.audit.dsar.list,
    dsarExport: orpc.audit.dsar.export,
    dsarErasure: orpc.audit.dsar.erasure,
    dsarGet: orpc.audit.dsar.get,
} as const

export type PlatformAuditEndpoints = typeof platformAuditEndpoints
