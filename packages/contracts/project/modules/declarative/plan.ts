import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { declarativePlanSchema } from './schemas'

/**
 * The document is `z.unknown()` on purpose: the server parses YAML/JSON and
 * answers with typed `diagnostics` (a precise path and code) instead of a
 * generic 400 from the transport. A document that is not even an object is a
 * diagnostic, not a rejected request.
 */
export const declarativePlanInputSchema = z.object({
    document: z.unknown(),
    /** Environment name used for preview resolution and env refs. */
    environment: z.string().min(1).optional(),
    pullRequestNumber: z.int().positive().optional(),
    branch: z.string().optional(),
    /** Environment-level values for `ref: 'environment'` entries. */
    environmentVariables: z.record(z.string(), z.string()).optional(),
})
export type DeclarativePlanInput = z.infer<typeof declarativePlanInputSchema>

const declarativePlanOps = standard.zod(
    declarativePlanSchema,
    'declarativePlan'
)

/**
 * POST /projects/{projectId}/declarative/plan
 *
 * Diff in, diff out — NO effects. The returned `planHash` is the hash `apply`
 * accepts; the caller shows the diff, then passes the hash back so the approved
 * plan is the plan that runs.
 */
export const declarativePlanContract = declarativePlanOps
    .create()
    .summary('Plan a deployer.yaml document against live state (no effects)')
    .path('/declarative/plan')
    .input((b) =>
        b
            .params((p) => p`/${p('projectId', z.uuid())}/declarative/plan`)
            .body(declarativePlanInputSchema)
    )
    .output(declarativePlanSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
