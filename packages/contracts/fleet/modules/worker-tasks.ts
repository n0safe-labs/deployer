import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Internal worker-task contract for the fleet service's scheduled workers.
 *
 * ── WHY THIS IS NOT IN `fleetServiceContract` ───────────────────────────────
 * The worker entrypoint signs system-actor requests to run one named task.
 * Keeping it off the public service router means no session can reach it.
 */
export const fleetWorkerTaskSchema = z.enum([
    'status-checks-sweep',
    'preview-ttl-sweep',
    'certificate-inventory-refresh',
    'ingress-dns-reconcile',
    'mesh-health-tick',
    'node-inventory-sync',
    'node-evacuation-sweep',
    'preview-cleanup-sweep',
    'preview-orphan-gc',
])

export const fleetWorkerTaskRunInputSchema = z.object({
    task: fleetWorkerTaskSchema,
})

export const fleetWorkerTaskRunOutputSchema = z.object({
    result: z.unknown(),
})

const runOps = standard.zod(
    fleetWorkerTaskRunOutputSchema,
    'fleetWorkerTaskRun'
)

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const fleetWorkerTasksContract = oc
    .meta(
        openapi({
            tags: ['Fleet (internal worker)'],
            prefix: '/internal/fleet/worker',
        })
    )
    .router({
        run: runOps
            .create()
            .path('/run')
            .input((b) => b.body(fleetWorkerTaskRunInputSchema))
            .output(fleetWorkerTaskRunOutputSchema)
            .errors(errors)
            .build(),
    })

export type FleetWorkerTasksContract = typeof fleetWorkerTasksContract
