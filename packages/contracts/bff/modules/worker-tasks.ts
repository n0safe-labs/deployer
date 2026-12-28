import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Internal worker-task contract for the BFF's scheduled workers.
 *
 * ── WHY THIS IS A SEPARATE CONTRACT ─────────────────────────────────────────
 * The worker entrypoint signs system-actor requests to run one named task.
 * Keeping it off the public BFF router means no session can reach it.
 */
export const bffWorkerTaskSchema = z.enum([
    'backups-tick',
    'platform-audit-retention-run',
    'metrics-sample',
    'alerts-evaluate',
])

export const bffWorkerTaskRunInputSchema = z.object({
    task: bffWorkerTaskSchema,
})

export const bffWorkerTaskRunOutputSchema = z.object({
    result: z.unknown(),
})

const runOps = standard.zod(bffWorkerTaskRunOutputSchema, 'bffWorkerTaskRun')

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const bffWorkerTasksContract = oc
    .meta(
        openapi({
            tags: ['BFF (internal worker)'],
            prefix: '/internal/bff/worker',
        })
    )
    .router({
        run: runOps
            .create()
            .path('/run')
            .input((b) => b.body(bffWorkerTaskRunInputSchema))
            .output(bffWorkerTaskRunOutputSchema)
            .errors(errors)
            .build(),
    })

export type BffWorkerTasksContract = typeof bffWorkerTasksContract
