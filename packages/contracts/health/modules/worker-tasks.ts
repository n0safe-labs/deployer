import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const healthWorkerTaskSchema = z.enum(['service-health-sweep'])

export type HealthWorkerTask = z.infer<typeof healthWorkerTaskSchema>

export const healthWorkerTaskInputSchema = z.object({
    task: healthWorkerTaskSchema,
})

export type HealthWorkerTaskInput = z.infer<typeof healthWorkerTaskInputSchema>

export const healthWorkerTasksRunOutputSchema = z.object({
    result: z.unknown(),
})

export type HealthWorkerTasksRunOutput = z.infer<
    typeof healthWorkerTasksRunOutputSchema
>

const healthWorkerTasksRunOps = standard.zod(
    healthWorkerTasksRunOutputSchema,
    'healthWorkerTasksRun'
)

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const healthWorkerTasksContract = oc
    .meta(
        openapi({
            tags: ['Health (internal worker)'],
            prefix: '/internal/health/worker',
        })
    )
    .router({
        run: healthWorkerTasksRunOps
            .create()
            .path('/run')
            .input((b) => b.body(healthWorkerTaskInputSchema))
            .output(healthWorkerTasksRunOutputSchema)
            .errors(errors)
            .build(),
    })

export type HealthWorkerTasksContract = typeof healthWorkerTasksContract
