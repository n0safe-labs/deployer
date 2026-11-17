import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { manifestGenerateResultSchema } from './schemas'

export const manifestGenerateQuerySchema = z.object({
    /**
     * `placeholder` (default) emits `{ sync: false }` for every env key: the
     * generated file never carries a secret value. `literal` is the explicit
     * opt-in for a project whose env values are not secrets.
     */
    envValues: z.enum(['placeholder', 'literal']).default('placeholder'),
})
export type ManifestGenerateQuery = z.infer<typeof manifestGenerateQuerySchema>

const manifestGenerateOps = standard.zod(
    manifestGenerateResultSchema,
    'manifestGenerate'
)

/**
 * GET /projects/:projectId/manifest/generate
 *
 * Build a `deployer.yaml` from the CURRENT state — the inverse of apply, used
 * to adopt an existing project without a hand-written file.
 */
export const manifestGenerateContract = manifestGenerateOps
    .read()
    .summary('Generate a deployer.yaml manifest from live state')
    .path('/manifest/generate')
    .input((b) =>
        b
            .params((p) => p`/${p('projectId', z.uuid())}/manifest/generate`)
            .query(manifestGenerateQuerySchema)
    )
    .output(manifestGenerateResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
