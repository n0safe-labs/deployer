import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    deployerManifestSchema,
    manifestApplyResultSchema,
} from './schemas'

export const manifestApplyInputSchema = z.object({
    manifest: deployerManifestSchema,
    /**
     * The `planHash` the caller showed a human. When present, a diff that no
     * longer hashes to this value is refused with a conflict — a plan computed
     * against state that changed underneath it must not be applied silently.
     */
    expectedPlanHash: z.string().min(1).optional(),
    environment: z.string().min(1).default('production'),
    pullRequestNumber: z.int().positive().optional(),
    branch: z.string().optional(),
    environmentVariables: z.record(z.string(), z.string()).optional(),
})
export type ManifestApplyInput = z.infer<typeof manifestApplyInputSchema>

const manifestApplyOps = standard.zod(
    manifestApplyResultSchema,
    'manifestApply'
)

/**
 * POST /projects/:projectId/manifest/apply
 *
 * Idempotent and ordered: project → environments → services → dependencies →
 * lock. Removal NEVER deletes (there is no `deleteService` call here). A
 * `ProjectConflict` on `expectedPlanHash` means the diff moved between plan and
 * apply; re-plan and re-approve.
 */
export const manifestApplyContract = manifestApplyOps
    .create()
    .summary('Apply a deployer.yaml manifest (idempotent, ordered)')
    .path('/manifest/apply')
    .input((b) =>
        b
            .params((p) => p`/${p('projectId', z.uuid())}/manifest/apply`)
            .body(manifestApplyInputSchema)
    )
    .output(manifestApplyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
