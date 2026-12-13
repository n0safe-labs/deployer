import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { declarativeDriftSchema } from './schemas'

const declarativeDriftOps = standard.zod(
    declarativeDriftSchema,
    'declarativeDrift'
)

/**
 * GET /projects/{projectId}/declarative/drift
 *
 * "Has live state departed from the document we applied?" Field names only, so
 * a project `read` can render the badge without seeing values. `secretDrift`
 * compares the stored hash with the current one — a rotation shows up as
 * `changed`, never as the value.
 */
export const declarativeDriftContract = declarativeDriftOps
    .read()
    .summary('Show drift between live state and the applied document')
    .path('/declarative/drift')
    .input((b) =>
        b.params((p) => p`/${p('projectId', z.uuid())}/declarative/drift`)
    )
    .output(declarativeDriftSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
