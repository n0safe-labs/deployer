import z from 'zod/v4'

import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { environmentVariableOps } from './shared'

/**
 * DELETE /projects/{id}/environments/{environmentId}/variables/{variableId}
 *
 * Removes ONE row. The resolved view then falls back to the project or service
 * layer for that key, if either sets it.
 */
export const projectDeleteEnvironmentVariableContract = environmentVariableOps
    .delete({ idFieldName: 'variableId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('id', z.uuid())}/environments/${p(
                    'environmentId',
                    z.uuid()
                )}/variables/${p('variableId', z.uuid())}`
        )
    )
    .output(z.object({ success: z.boolean(), message: z.string() }))
    .errors((e) => [
        // 404 for an unknown project/environment/variable; 403 to read-only.
        ...standardDomainErrorContracts(e),
    ])
    .build()
