import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { resolvedEnvironmentVariableSchema } from './shared'

const resolvedVariableOps = standard.zod(
    resolvedEnvironmentVariableSchema,
    'resolvedEnvironmentVariable'
)

/**
 * GET /projects/{id}/environments/{environmentId}/variables/resolved?serviceId=
 *
 * The environment's own view of the resolution order: project defaults, then
 * this environment, then the named service — one row per key, with the layer
 * that won. `serviceId` is optional; without it the answer is the environment's
 * view (project + environment).
 *
 * This is NOT the per-service matrix (`resolveServiceEnvironmentVariables`):
 * that one resolves the dependency graph for every environment at once and is
 * what the deploy path reads.
 */
export const projectResolveEnvironmentVariablesContract = resolvedVariableOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/environments/${p(
                        'environmentId',
                        z.uuid()
                    )}/variables/resolved`
            )
            .query(z.object({ serviceId: z.uuid().optional() }))
    )
    .output(z.object({ variables: z.array(resolvedEnvironmentVariableSchema) }))
    .errors((e) => [
        // 404 for an unknown project/environment, or a service of another
        // project; 403 when the caller may not read the project.
        ...standardDomainErrorContracts(e),
    ])
    .build()
