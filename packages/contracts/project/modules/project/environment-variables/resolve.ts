import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { serviceEnvironmentResolveOutputSchema } from './shared'

const serviceEnvironmentResolveOps = standard.zod(
    serviceEnvironmentResolveOutputSchema,
    'serviceEnvironmentVariables'
)

/**
 * GET /projects/{id}/services/{serviceId}/environment-variables?required=A,B
 *
 * The resolved matrix: one column per environment of the project, each with
 * the winning value per key, its layer, and the missing/required report.
 * `required` is a comma-separated list of keys that must resolve; an absent or
 * empty one is reported in `missing` instead of being defaulted.
 */
export const projectResolveServiceEnvironmentVariablesContract =
    serviceEnvironmentResolveOps
        .list()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/${p('id', z.uuid())}/services/${p(
                            'serviceId',
                            z.uuid()
                        )}/environment-variables`
                )
                .query(z.object({ required: z.string().optional() }))
        )
        .output(serviceEnvironmentResolveOutputSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()
