import z from 'zod/v4'

import { environmentKindSchema } from '@deployer/contracts-common'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { declarativeDiagnosticListSchema } from './diagnostics'

/**
 * Environment lifecycle support for the declarative screen.
 *
 * Clone creates a target environment (or fills an existing one) from a source,
 * and pause/resume stops new deployments without deleting anything. Promotion is
 * deliberately absent: it stays the runtime's `deploymentContract.promote`, and
 * the BFF delegates to it rather than growing a second promote here.
 */

export const declarativeEnvironmentCloneTargetSchema = z.discriminatedUnion(
    'mode',
    [
        z
            .object({
                mode: z.literal('new'),
                name: z.string().min(1).max(100),
                /** Defaults to the source environment's kind on the server. */
                kind: environmentKindSchema.optional(),
            })
            .strict(),
        z
            .object({
                mode: z.literal('existing'),
                environmentId: z.uuid(),
            })
            .strict(),
    ]
)
export type DeclarativeEnvironmentCloneTarget = z.infer<
    typeof declarativeEnvironmentCloneTargetSchema
>

export const declarativeEnvironmentCloneCopySchema = z
    .object({
        services: z.boolean().default(true),
        variables: z.boolean().default(true),
        resources: z.boolean().default(true),
    })
    .strict()
    .default({ services: true, variables: true, resources: true })
export type DeclarativeEnvironmentCloneCopy = z.infer<
    typeof declarativeEnvironmentCloneCopySchema
>

export const declarativeEnvironmentCloneInputSchema = z.object({
    target: declarativeEnvironmentCloneTargetSchema,
    copy: declarativeEnvironmentCloneCopySchema,
    /** A clone is a preview until the caller says otherwise. */
    dryRun: z.boolean().default(true),
})
export type DeclarativeEnvironmentCloneInput = z.infer<
    typeof declarativeEnvironmentCloneInputSchema
>

export const declarativeEnvironmentCloneChangeSchema = z.object({
    entity: z.enum(['environment', 'service-link', 'variable', 'resource']),
    name: z.string(),
    action: z.enum(['create', 'update', 'no-op']),
    /** Field NAMES only; a variable value never appears here. */
    fields: z.array(z.string()).default([]),
})
export type DeclarativeEnvironmentCloneChange = z.infer<
    typeof declarativeEnvironmentCloneChangeSchema
>

export const declarativeEnvironmentCloneResultSchema = z.object({
    sourceEnvironmentId: z.uuid(),
    /** Null in a dry run that names a new target. */
    targetEnvironmentId: z.uuid().nullable(),
    targetName: z.string(),
    dryRun: z.boolean(),
    changes: z.array(declarativeEnvironmentCloneChangeSchema),
    diagnostics: declarativeDiagnosticListSchema,
})
export type DeclarativeEnvironmentCloneResult = z.infer<
    typeof declarativeEnvironmentCloneResultSchema
>

/**
 * Pause/resume requires an explicit `confirm: true`: it changes whether new
 * deployments can start in the environment, so an accidental toggle is refused
 * at the boundary rather than relying on the UI.
 */
export const declarativeEnvironmentPauseInputSchema = z.object({
    paused: z.boolean(),
    confirm: z.literal(true),
})
export type DeclarativeEnvironmentPauseInput = z.infer<
    typeof declarativeEnvironmentPauseInputSchema
>

export const declarativeEnvironmentPauseResultSchema = z.object({
    environmentId: z.uuid(),
    name: z.string(),
    paused: z.boolean(),
})
export type DeclarativeEnvironmentPauseResult = z.infer<
    typeof declarativeEnvironmentPauseResultSchema
>

const declarativeEnvironmentOps = standard.zod(
    declarativeEnvironmentCloneResultSchema,
    'declarativeEnvironment'
)

/**
 * POST /projects/{projectId}/declarative/environments/{environmentId}/clone
 *
 * `environmentId` is the SOURCE. The body chooses a new target (name) or an
 * existing one; `dryRun` defaults to true.
 */
export const declarativeEnvironmentCloneContract = declarativeEnvironmentOps
    .create()
    .summary(
        'Clone an environment into a new or existing target (dry-run by default)'
    )
    .path('/declarative/environments/{environmentId}/clone')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('projectId', z.uuid())}/declarative/environments/${p('environmentId', z.uuid())}/clone`
            )
            .body(declarativeEnvironmentCloneInputSchema)
    )
    .output(declarativeEnvironmentCloneResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * PUT /projects/{projectId}/declarative/environments/{environmentId}/pause
 *
 * Pause stops new deployments; resume allows them again. Nothing is deleted.
 */
export const declarativeEnvironmentPauseContract = declarativeEnvironmentOps
    .update()
    .summary('Pause or resume an environment (explicit confirmation required)')
    .path('/declarative/environments/{environmentId}/pause')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('projectId', z.uuid())}/declarative/environments/${p('environmentId', z.uuid())}/pause`
            )
            .body(declarativeEnvironmentPauseInputSchema)
    )
    .output(declarativeEnvironmentPauseResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
