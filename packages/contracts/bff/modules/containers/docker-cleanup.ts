import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { nodeScopeUnsupportedError } from '@deployer/fleet-contracts'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    dockerCleanupPolicyObjectSchema,
    dockerCleanupPolicySchema,
    dockerCleanupRunBodySchema,
    dockerCleanupRunDetailQuerySchema,
    dockerCleanupRunListSchema,
    dockerCleanupRunQuerySchema,
    dockerCleanupRunSchema,
    dockerCleanupStatusSchema,
    dockerCleanupTriggerResultSchema,
} from '@deployer/runtime-contracts'

export * from '@deployer/runtime-contracts/modules/docker/cleanup'

/**
 * Docker cleanup — the node's disk-reclamation policy and run history.
 *
 * ── WHY THE PROCEDURES ARE DECLARED HERE, WITH THE SAME SHAPES ──────────────
 * The runtime serves cleanup under `/docker/cleanup/*` (the service's own
 * namespace). The console's public surface is `/cleanup/*`, so the BFF declares
 * these six procedures against the runtime's schemas and forwards to the
 * runtime client, whose bound contract reaches the service paths. Shapes are
 * preserved exactly; only the public prefix is normalised.
 */

const policyOps = standard.zod(
    dockerCleanupPolicyObjectSchema,
    'dockerCleanupPolicy'
)
const runOps = standard.zod(dockerCleanupRunSchema, 'dockerCleanupRun')
const statusOps = standard.zod(dockerCleanupStatusSchema, 'dockerCleanupStatus')
const triggerOps = standard.zod(
    dockerCleanupTriggerResultSchema,
    'dockerCleanupRun'
)
const runListOps = standard.zod(dockerCleanupRunListSchema, 'dockerCleanupRun')

/** Policy replacement and a manual run name the node they target. */
const dockerCleanupPolicyUpdateBodySchema = dockerCleanupPolicySchema.extend({
    nodeId: z.string().min(1),
})
const dockerCleanupRunInputSchema = dockerCleanupRunBodySchema.extend({
    nodeId: z.string().min(1),
})

export const bffDockerCleanupPolicyContract = policyOps
    .read()
    .path('/policy')
    .input(z.object({}))
    .output(dockerCleanupPolicyObjectSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Save the complete policy; the runtime treats this as a replace, not a merge. */
export const bffDockerCleanupPolicyUpdateContract = policyOps
    .create()
    .method('PATCH')
    .path('/policy')
    .input((b) => b.body(dockerCleanupPolicyUpdateBodySchema))
    .output(dockerCleanupPolicyObjectSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        nodeScopeUnsupportedError(e),
    ])
    .build()

export const bffDockerCleanupStatusContract = statusOps
    .read()
    .path('/status')
    .input(z.object({}))
    .output(dockerCleanupStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Manual trigger. It bypasses the disk threshold, never the enabled/dry-run policy. */
export const bffDockerCleanupRunContract = triggerOps
    .create()
    .path('/run')
    .input((b) => b.body(dockerCleanupRunInputSchema))
    .output(dockerCleanupTriggerResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        nodeScopeUnsupportedError(e),
    ])
    .build()

export const bffDockerCleanupRunsContract = runListOps
    .list()
    .path('/runs')
    .input((b) => b.query(dockerCleanupRunQuerySchema))
    .output(dockerCleanupRunListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffDockerCleanupRunDetailContract = runOps
    .read()
    .path('/runs/{id}')
    .input((b) => b.params(dockerCleanupRunDetailQuerySchema))
    .output(dockerCleanupRunSchema.nullable())
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dockerCleanupBffContract = oc
    .meta(openapi({ tags: ['Docker Cleanup'], prefix: '/cleanup' }))
    .router({
        policy: bffDockerCleanupPolicyContract,
        updatePolicy: bffDockerCleanupPolicyUpdateContract,
        status: bffDockerCleanupStatusContract,
        run: bffDockerCleanupRunContract,
        runs: bffDockerCleanupRunsContract,
        runDetail: bffDockerCleanupRunDetailContract,
    })
