import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Environment divergence diff at the edge (E03-B).
 *
 * The BFF composes the project service's reads (both environments, both
 * variable lists, the project's service links, the environment list) and
 * groups the differences by kind. A section that could not be read is
 * listed in `unavailable` with the real reason and omitted from `groups` —
 * the diff never claims equality it did not read. Secret values are never
 * compared or carried: secrets compare by presence and fingerprint only.
 */

export const environmentDiffSummarySchema = z.object({
    id: z.uuid(),
    name: z.string(),
    kind: z.enum(['stable', 'preview', 'ephemeral']),
    status: z.string(),
    paused: z.boolean(),
})
export type EnvironmentDiffSummary = z.output<
    typeof environmentDiffSummarySchema
>

export const environmentDiffGroupKindSchema = z.enum([
    'config',
    'variables',
    'secrets',
    'services',
    'links',
])
export type EnvironmentDiffGroupKind = z.output<
    typeof environmentDiffGroupKindSchema
>

export const environmentDiffItemSchema = z.object({
    name: z.string(),
    left: z.string().nullable(),
    right: z.string().nullable(),
    note: z.string().nullable(),
})
export type EnvironmentDiffItem = z.output<typeof environmentDiffItemSchema>

export const environmentDiffGroupSchema = z.object({
    kind: environmentDiffGroupKindSchema,
    count: z.number().int().nonnegative(),
    items: z.array(environmentDiffItemSchema),
})
export type EnvironmentDiffGroup = z.output<typeof environmentDiffGroupSchema>

export const environmentDiffUnavailableSchema = z.object({
    section: z.string(),
    reason: z.string(),
})
export type EnvironmentDiffUnavailable = z.output<
    typeof environmentDiffUnavailableSchema
>

export const environmentDiffSchema = z.object({
    left: environmentDiffSummarySchema,
    right: environmentDiffSummarySchema,
    groups: z.array(environmentDiffGroupSchema),
    unavailable: z.array(environmentDiffUnavailableSchema),
    generatedAt: z.string(),
})
export type EnvironmentDiff = z.output<typeof environmentDiffSchema>

export const environmentDiffQuerySchema = z.object({
    leftId: z.uuid(),
    rightId: z.uuid(),
})
export type EnvironmentDiffQuery = z.output<typeof environmentDiffQuerySchema>

const diffOps = standard.zod(environmentDiffSchema, 'environmentDiff')

/** `GET /projects/{projectId}/environments/diff?leftId=&rightId=` */
export const bffEnvironmentDiffContract = diffOps
    .read({ idFieldName: 'projectId', idSchema: z.uuid() })
    .path('/projects/{projectId}/environments/diff')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/projects/${p('projectId', z.uuid())}/environments/diff`
            )
            .query(environmentDiffQuerySchema)
    )
    .output(environmentDiffSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const environmentsDiffContract = oc.router({
    diff: bffEnvironmentDiffContract,
})

export type EnvironmentsDiffContract = typeof environmentsDiffContract
