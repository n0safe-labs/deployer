import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    environmentKindSchema,
    projectEnvironmentSchema,
} from '@deployer/contracts-entities'
import { standardDomainErrorContracts } from '@deployer/orpc-utils'

import { projectEnvironmentOps } from './shared'

/**
 * Environment clone manifest (E03-B).
 *
 * Cloning copies only the selected parts of a source environment into a NEW
 * environment and answers with a manifest: what was really inserted
 * (`copied` counts are real inserts, never a plan), what was deliberately
 * NOT copied (`skipped`, one row per omission with its reason), and the
 * category-level warnings for every include flag left off. Runtime metadata
 * is never copied, whatever the flags say.
 */

export const environmentCloneIncludeSchema = z
    .object({
        /** Environment variables (service-scoped rows also need `services`). */
        variables: z.boolean().default(true),
        /** Secret-reference bindings, re-pointed at the copied variables. */
        secretReferences: z.boolean().default(true),
        /** The service set (service↔environment links). */
        services: z.boolean().default(true),
        /** The environment config itself (rules/trigger/domain/deployment…). */
        config: z.boolean().default(true),
    })
    .strict()
export type EnvironmentCloneInclude = z.output<
    typeof environmentCloneIncludeSchema
>

export const environmentCloneManifestInputSchema = z
    .object({
        name: z.string().min(1).max(100),
        kind: environmentKindSchema.optional(),
        include: environmentCloneIncludeSchema.default({
            variables: true,
            secretReferences: true,
            services: true,
            config: true,
        }),
    })
    .strict()
export type EnvironmentCloneManifestInput = z.output<
    typeof environmentCloneManifestInputSchema
>

export const environmentCloneSkippedKindSchema = z.enum([
    'variable',
    'secretReference',
    'service',
])
export type EnvironmentCloneSkippedKind = z.output<
    typeof environmentCloneSkippedKindSchema
>

export const environmentCloneSkippedSchema = z.object({
    kind: environmentCloneSkippedKindSchema,
    name: z.string(),
    reason: z.string(),
})
export type EnvironmentCloneSkipped = z.output<
    typeof environmentCloneSkippedSchema
>

export const environmentCloneManifestOutputSchema = z.object({
    environment: projectEnvironmentSchema,
    copied: z.object({
        config: z.boolean(),
        variables: z.number().int().nonnegative(),
        secretReferences: z.number().int().nonnegative(),
        services: z.number().int().nonnegative(),
    }),
    skipped: z.array(environmentCloneSkippedSchema),
    warnings: z.array(z.string()),
})
export type EnvironmentCloneManifestOutput = z.output<
    typeof environmentCloneManifestOutputSchema
>

export const projectCloneEnvironmentManifestContract = projectEnvironmentOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', b.entitySchema.shape.projectId)}/environments/${p('environmentId', b.entitySchema.shape.id)}/clone-manifest`
            )
            .body(environmentCloneManifestInputSchema)
    )
    .output(environmentCloneManifestOutputSchema)
    .errors((e) => [
        // 404 forbidden/source missing via typed clone codes; 409 name taken.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/** The one-procedure router the BFF binds with `effectFor('project', …)`. */
export const projectCloneManifestContract = oc.router({
    cloneManifest: projectCloneEnvironmentManifestContract,
})
