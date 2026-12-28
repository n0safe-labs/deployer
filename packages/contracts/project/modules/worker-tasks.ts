import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const projectWorkerTaskSchema = z.enum(['domain-verification-run'])

export type ProjectWorkerTask = z.infer<typeof projectWorkerTaskSchema>

export const projectWorkerTaskInputSchema = z.object({
    task: projectWorkerTaskSchema,
})

export type ProjectWorkerTaskInput = z.infer<
    typeof projectWorkerTaskInputSchema
>

export const projectWorkerTasksRunOutputSchema = z.object({
    result: z.unknown(),
})

export type ProjectWorkerTasksRunOutput = z.infer<
    typeof projectWorkerTasksRunOutputSchema
>

const projectWorkerTasksRunOps = standard.zod(
    projectWorkerTasksRunOutputSchema,
    'projectWorkerTasksRun'
)

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const projectWorkerTasksContract = oc
    .meta(
        openapi({
            tags: ['Project (internal worker)'],
            prefix: '/internal/project/worker',
        })
    )
    .router({
        run: projectWorkerTasksRunOps
            .create()
            .path('/run')
            .input((b) => b.body(projectWorkerTaskInputSchema))
            .output(projectWorkerTasksRunOutputSchema)
            .errors(errors)
            .build(),
    })

export type ProjectWorkerTasksContract = typeof projectWorkerTasksContract
