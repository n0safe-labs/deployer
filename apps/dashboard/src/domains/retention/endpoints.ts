'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat alias record for every `retention.*` procedure the screen calls.
 *
 * The contract namespace is added to `bffContract` by the H08 integration
 * snippet (`retention: bffRetentionContract`); until that wiring lands `orpc`
 * has no `retention` key and this module is only imported by the dashboard
 * route after the primary applies the snippet.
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
