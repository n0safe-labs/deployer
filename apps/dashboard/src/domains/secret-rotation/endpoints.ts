'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat aliases for every `secretRotation.*` procedure, under its actual op name.
 *
 * The namespace lives in the composed BFF contract; the dashboard binds the
 * generated oRPC TanStack helpers for reads, mutations and invalidation keys.
 */
export const secretRotationEndpoints = {
    health: orpc.secretRotation.health,
    policiesList: orpc.secretRotation.policies.list,
    policiesCreate: orpc.secretRotation.policies.create,
    policiesGet: orpc.secretRotation.policies.get,
    policiesUpdate: orpc.secretRotation.policies.update,
    policiesDelete: orpc.secretRotation.policies.delete,
    policiesRotateNow: orpc.secretRotation.policies.rotateNow,
    policiesRuns: orpc.secretRotation.policies.runs,
    policiesLeases: orpc.secretRotation.policies.leases,
    leaseReveal: orpc.secretRotation.leases.reveal,
} as const

export type SecretRotationEndpoints = typeof secretRotationEndpoints
