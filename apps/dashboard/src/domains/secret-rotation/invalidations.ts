'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { secretRotationEndpoints } from './endpoints'

/**
 * Every rotation write refreshes the whole `secretRotation` scope: the policy
 * list, one policy's detail, leases, run ledger and scheduler health all read
 * from the same runtime state. The reveal result is never put into a query;
 * only these keys are invalidated, so the next read shows the one-time reveal
 * state the server now stores.
 */
const refreshSecretRotation = () => [orpc.secretRotation.key()]

export const secretRotationInvalidations = defineInvalidations(
    secretRotationEndpoints,
    {
        policiesCreate: refreshSecretRotation,
        policiesUpdate: refreshSecretRotation,
        policiesDelete: refreshSecretRotation,
        policiesRotateNow: refreshSecretRotation,
        leaseReveal: refreshSecretRotation,
    }
)
