import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { environmentVariableListSchema } from './shared'

const environmentVariableListOps = standard.zod(
    environmentVariableListSchema,
    'environmentVariables'
)

/**
 * GET /projects/{id}/environments/{environmentId}/variables
 *
 * The environment layer only — the values the env editor owns. Secret values
 * are returned masked with a `ref`, never in clear.
 */
export const projectListEnvironmentVariablesContract =
    environmentVariableListOps
        .list()
        .input((b) =>
            b.params(
                (p) =>
                    p`/${p('id', z.uuid())}/environments/${p(
                        'environmentId',
                        z.uuid()
                    )}/variables`
            )
        )
        .output(environmentVariableListSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()
