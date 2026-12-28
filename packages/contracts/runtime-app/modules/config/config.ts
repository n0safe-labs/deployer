import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * One resolved variable in the workload's config snapshot.
 *
 * `source` records which layer supplied the value; `scope` says whether the
 * workload uses it at build time, runtime, or both. Secret values are withheld
 * as `null`.
 */
export const runtimeConfigVariableSchema = z.object({
    key: z.string(),
    source: z.enum([
        'project',
        'dependency',
        'environment',
        'group',
        'service',
        'preview',
    ]),
    scope: z.enum(['build', 'runtime', 'both']),
    secret: z.boolean(),
    value: z.string().nullable(),
})
export type RuntimeConfigVariable = z.output<typeof runtimeConfigVariableSchema>

/**
 * The resolved configuration of the calling deployment.
 *
 * The workload token identifies the deployment, so the request carries no id;
 * every variable is resolved server-side for that deployment.
 */
export const runtimeConfigSnapshotSchema = z.object({
    deploymentId: z.string(),
    serviceId: z.string(),
    projectId: z.string(),
    environment: z.string(),
    environmentId: z.string(),
    environmentName: z.string(),
    environmentKind: z.string(),
    variables: z.array(runtimeConfigVariableSchema),
    generatedAt: z.string(),
})
export type RuntimeConfigSnapshot = z.output<typeof runtimeConfigSnapshotSchema>

// Zero input like `meta.info` and `metrics.snapshot`: no parameters, but the
// agent still authenticates the request against the workload token.
export const runtimeConfigGetContract = standard
    .zod(runtimeConfigSnapshotSchema, 'runtimeConfigSnapshot')
    .list()
    .path('/v1/config')
    .input(z.object({}))
    .output(runtimeConfigSnapshotSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
