'use client'

import { orpc } from '@/lib/orpc'

/**
 * Audit SIEM stream endpoints.
 *
 * Assumes the primary wires the audit-stream contract into the root
 * `bffContract` namespace `auditStream`. Input shapes come directly from
 * `@deployer/bff-contracts/modules/audit-stream/audit-stream`.
 */
export const auditStreamEndpoints = {
    list: orpc.auditStream.list,
    get: orpc.auditStream.get,
    create: orpc.auditStream.create,
    update: orpc.auditStream.update,
    enable: orpc.auditStream.enable,
    disable: orpc.auditStream.disable,
    delete: orpc.auditStream.delete,
    test: orpc.auditStream.test,
    rotateCredential: orpc.auditStream.rotateCredential,
    status: orpc.auditStream.status,
    deliveries: orpc.auditStream.deliveries,
} as const

export type AuditStreamEndpoints = typeof auditStreamEndpoints
