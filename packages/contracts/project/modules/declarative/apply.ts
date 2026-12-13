import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { declarativeApplyResultSchema } from './schemas'

/**
 * `expectedPlanHash` is REQUIRED: apply refuses to run a diff the caller never
 * showed a human. A stale hash is a typed `refused` status, not an incidental
 * conflict retried until the state happens to match.
 */
export const declarativeApplyInputSchema = z.object({
    document: z.unknown(),
    expectedPlanHash: z.string().min(1),
    environment: z.string().min(1).optional(),
    pullRequestNumber: z.int().positive().optional(),
    branch: z.string().optional(),
    environmentVariables: z.record(z.string(), z.string()).optional(),
})
export type DeclarativeApplyInput = z.infer<
    typeof declarativeApplyInputSchema
>

const declarativeApplyOps = standard.zod(
    declarativeApplyResultSchema,
    'declarativeApply'
)

/**
 * POST /projects/{projectId}/declarative/apply
 *
 * Idempotent and ordered, exactly like the manifest apply it builds on. Removal
 * never deletes; a `refused` result says the diff moved between plan and apply.
 */
export const declarativeApplyContract = declarativeApplyOps
    .create()
    .summary('Apply a deployer.yaml document (idempotent, stale plan refused)')
    .path('/declarative/apply')
    .input((b) =>
        b
            .params((p) => p`/${p('projectId', z.uuid())}/declarative/apply`)
            .body(declarativeApplyInputSchema)
    )
    .output(declarativeApplyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
