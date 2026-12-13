'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat aliases for every `workloadIdentity.*` procedure the workload-identity
 * hooks call. The public `exchange` procedure is workload-facing (the signed
 * JWT is the credential) and no dashboard hook calls it, so it has no alias.
 */
export const workloadIdentityEndpoints = {
    list: orpc.workloadIdentity.list,
    create: orpc.workloadIdentity.create,
    update: orpc.workloadIdentity.update,
    revoke: orpc.workloadIdentity.revoke,
} as const

export type WorkloadIdentityEndpoints = typeof workloadIdentityEndpoints
