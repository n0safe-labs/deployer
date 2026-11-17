import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    environmentVariableListSchema,
    updateEnvironmentVariablesInputSchema,
} from './shared'

const environmentVariableListOps = standard.zod(
    environmentVariableListSchema,
    'environmentVariables'
)

/**
 * PUT /projects/{id}/environments/{environmentId}/variables
 *
 * Replaces the environment layer. A key omitted from `variables` is deleted.
 * Duplicate keys are refused instead of silently last-wins.
 */
export const projectUpdateEnvironmentVariablesContract =
    environmentVariableListOps
        .update()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/${p('id', z.uuid())}/environments/${p(
                            'environmentId',
                            z.uuid()
                        )}/variables`
                )
                .body(updateEnvironmentVariablesInputSchema)
        )
        .output(environmentVariableListSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()
