import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { manifestDriftSchema } from './schemas'

const manifestDriftOps = standard.zod(manifestDriftSchema, 'manifestDrift')

/**
 * GET /projects/:projectId/manifest/drift
 *
 * "Has live state departed from the manifest we applied?" — field names only,
 * so a project `read` can render the badge without seeing values.
 */
export const manifestDriftContract = manifestDriftOps
    .read()
    .summary('Show drift between live state and the applied manifest')
    .path('/manifest/drift')
    .input((b) =>
        b.params((p) => p`/${p('projectId', z.uuid())}/manifest/drift`)
    )
    .output(manifestDriftSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
