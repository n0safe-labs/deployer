import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const identityWorkerTaskSchema = z.enum([
    'email-outbox-flush',
    'notifications-digest',
    'notifications-escalation',
    'analytics-reports-run',
    'auth-audit-retention-run',
])

export type IdentityWorkerTask = z.infer<typeof identityWorkerTaskSchema>

export const identityWorkerTaskInputSchema = z.object({
    task: identityWorkerTaskSchema,
})

export type IdentityWorkerTaskInput = z.infer<
    typeof identityWorkerTaskInputSchema
>

export const identityWorkerTasksRunOutputSchema = z.object({
    result: z.unknown(),
})

export type IdentityWorkerTasksRunOutput = z.infer<
    typeof identityWorkerTasksRunOutputSchema
>

const identityWorkerTasksRunOps = standard.zod(
    identityWorkerTasksRunOutputSchema,
    'identityWorkerTasksRun'
)

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const identityWorkerTasksContract = oc
    .meta(
        openapi({
            tags: ['Identity (internal worker)'],
            prefix: '/internal/identity/worker',
        })
    )
    .router({
        run: identityWorkerTasksRunOps
            .create()
            .path('/run')
            .input((b) => b.body(identityWorkerTaskInputSchema))
            .output(identityWorkerTasksRunOutputSchema)
            .errors(errors)
            .build(),
    })

export type IdentityWorkerTasksContract = typeof identityWorkerTasksContract
