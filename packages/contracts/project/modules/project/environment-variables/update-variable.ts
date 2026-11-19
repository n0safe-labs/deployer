import z from 'zod/v4'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    environmentVariableOps,
    environmentVariableUpdateInputSchema,
} from './shared'

/**
 * PATCH /projects/{id}/environments/{environmentId}/variables/{variableId}
 *
 * Patches ONE row. Every field is optional; an absent `value` keeps the stored
 * one, which is the only way to edit a secret the API never returns.
 */
export const projectUpdateEnvironmentVariableContract = environmentVariableOps
    .update({ idFieldName: 'variableId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/environments/${p(
                        'environmentId',
                        z.uuid()
                    )}/variables/${p('variableId', z.uuid())}`
            )
            .body(environmentVariableUpdateInputSchema)
    )
    .output((b) => b.entitySchema)
    .errors((e) => [
        // 404 for an unknown project/environment/variable; 409 when a rename
        // collides with another key; 403 when the caller may only read.
        ...standardDomainErrorContracts(e),
    ])
    .build()
