import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { deployerManifestSchema, manifestPlanSchema } from './schemas'

/**
 * The context plan/apply need beyond the file itself: which environment the
 * previews are resolved for, and the environment-level values that
 * `ref: 'environment'` entries point at.
 */
export const manifestPlanInputSchema = z.object({
    manifest: deployerManifestSchema,
    /** Environment name used for preview resolution and env refs. */
    environment: z.string().min(1).default('production'),
    pullRequestNumber: z.int().positive().optional(),
    branch: z.string().optional(),
    /**
     * Environment-level variables for `ref: 'environment'` entries. Supplied by
     * the caller (CLI/UI); never read from the deployment row here.
     */
    environmentVariables: z.record(z.string(), z.string()).optional(),
})
export type ManifestPlanInput = z.infer<typeof manifestPlanInputSchema>

const manifestPlanOps = standard.zod(manifestPlanSchema, 'manifestPlan')

/**
 * POST /projects/:projectId/manifest/plan
 *
 * Diff in, diff out — NO effects. The returned `planHash` is what `apply`
 * accepts; the caller shows the diff, then passes the hash back so the plan it
 * approved is the plan that runs.
 */
export const manifestPlanContract = manifestPlanOps
    .create()
    .summary('Diff a deployer.yaml manifest against live state (no effects)')
    .path('/manifest/plan')
    .input((b) =>
        b
            .params((p) => p`/${p('projectId', z.uuid())}/manifest/plan`)
            .body(manifestPlanInputSchema)
    )
    .output(manifestPlanSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
