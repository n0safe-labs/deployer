import z from 'zod/v4'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    environmentVariableOps,
    environmentVariableRotateInputSchema,
} from './shared'

/**
 * POST /projects/{id}/environments/{environmentId}/variables/{variableId}/rotate
 *
 * Store a new generation of a secret. The previous value stays on the row and
 * keeps running workloads valid until the scope's next successful deployment;
 * nothing auto-rotates and no deploy is triggered by this write.
 */
export const projectRotateEnvironmentVariableContract = environmentVariableOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/environments/${p(
                        'environmentId',
                        z.uuid()
                    )}/variables/${p('variableId', z.uuid())}/rotate`
            )
            .body(environmentVariableRotateInputSchema)
    )
    .output((b) => b.entitySchema)
    .errors((e) => [
        // 404 for an unknown project/environment/variable; 400 for a row that
        // is not a rotatable fixed secret; 403 when the caller may only read.
        ...standardDomainErrorContracts(e),
    ])
    .build()
