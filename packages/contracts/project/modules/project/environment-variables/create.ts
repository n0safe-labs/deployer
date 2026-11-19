import z from 'zod/v4'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    environmentVariableCreateInputSchema,
    environmentVariableOps,
} from './shared'

/**
 * POST /projects/{id}/environments/{environmentId}/variables
 *
 * Adds ONE row. The bulk `PUT …/variables` still exists for a full replace; the
 * editor uses this so a concurrent edit of another row cannot be overwritten
 * with a stale copy of the list.
 */
export const projectCreateEnvironmentVariableContract = environmentVariableOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/environments/${p(
                        'environmentId',
                        z.uuid()
                    )}/variables`
            )
            .body(environmentVariableCreateInputSchema)
    )
    .output((b) => b.entitySchema)
    .errors((e) => [
        // 404 for an unknown project/environment; 409 for a duplicate key;
        // 403 when the caller may only read the project.
        ...standardDomainErrorContracts(e),
    ])
    .build()
