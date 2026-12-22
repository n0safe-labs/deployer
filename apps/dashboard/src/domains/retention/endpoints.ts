'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat alias record for every `retention.*` procedure the screen calls.
 *
 * The H08 `retention` namespace is composed into `bffContract`, so `orpc.retention`
 * exposes the real contract procedures and input shapes.
 */
export const retentionEndpoints = {
    policiesList: orpc.retention.policies.list,
    policiesGet: orpc.retention.policies.get,
    policiesUpsert: orpc.retention.policies.upsert,
    policiesDelete: orpc.retention.policies.delete,
    status: orpc.retention.status,
    runsList: orpc.retention.runs.list,
    enforce: orpc.retention.enforce,
    dryRun: orpc.retention.dryRun,
} as const

export type RetentionEndpoints = typeof retentionEndpoints
