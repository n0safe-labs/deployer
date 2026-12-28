import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * One resolved variable in the workload's config snapshot.
 *
 * This mirrors the runtime-app config wire shape locally; the project contract
 * package must not import the runtime-app contract package.
 */
export const projectWorkloadConfigVariableSchema = z.object({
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
export type ProjectWorkloadConfigVariable = z.output<
    typeof projectWorkloadConfigVariableSchema
>

/** The resolved configuration of the calling deployment. */
export const projectWorkloadConfigSnapshotSchema = z.object({
    deploymentId: z.string(),
    serviceId: z.string(),
    projectId: z.string(),
    environment: z.string(),
    environmentId: z.string(),
    environmentName: z.string(),
    environmentKind: z.string(),
    variables: z.array(projectWorkloadConfigVariableSchema),
    generatedAt: z.string(),
})
export type ProjectWorkloadConfigSnapshot = z.output<
    typeof projectWorkloadConfigSnapshotSchema
>

export const projectWorkloadConfigContract = standard
    .zod(projectWorkloadConfigSnapshotSchema, 'projectWorkloadConfigSnapshot')
    .list()
    .path('/workload/config')
    .input(z.object({}))
    .output(projectWorkloadConfigSnapshotSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
