import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * ENVIRONMENT VARIABLES — the per-environment layer of the variable resolution
 * order (project → environment → service).
 *
 * The table exists (`environment_variables`, encrypted at rest) but had no
 * contract, so nothing could write it and nothing read it. These are the four
 * writes plus one read that names the winning layer per key.
 */

/** Where a resolved value came from, in increasing precedence. */
export const environmentVariableSourceSchema = z.enum([
    'project',
    'environment',
    'service',
])
export type EnvironmentVariableSource = z.infer<
    typeof environmentVariableSourceSchema
>

/**
 * One stored row, MASKED.
 *
 * `value` is the plaintext only for non-secret rows. A secret's value is never
 * serialized: the response carries `value: null` and `hasValue: true`, so the UI
 * can show "set" without the material. Revealing a secret is a separate,
 * step-up-gated action (wave-3 secret UX), not a side effect of listing.
 */
export const environmentVariableSchema = z.object({
    id: z.uuid(),
    key: z.string(),
    value: z.string().nullable(),
    isSecret: z.boolean(),
    /** True when a value is stored, whether or not it may be read back. */
    hasValue: z.boolean(),
    description: z.string().nullable(),
    category: z.string().nullable(),
    updatedAt: z.string(),
})

export type EnvironmentVariable = z.infer<typeof environmentVariableSchema>

/** One key after resolving the three layers; `source` names the winner. */
export const resolvedEnvironmentVariableSchema = z.object({
    key: z.string(),
    value: z.string().nullable(),
    isSecret: z.boolean(),
    source: environmentVariableSourceSchema,
})

export type ResolvedEnvironmentVariable = z.infer<
    typeof resolvedEnvironmentVariableSchema
>

export const environmentVariableKeySchema = z
    .string()
    .min(1)
    .max(255)
    .regex(
        /^[A-Za-z_][A-Za-z0-9_-]*$/,
        'A variable key is letters, digits, underscores and dashes, and does not start with a digit'
    )

const environmentVariableOps = standard.zod(
    environmentVariableSchema,
    'environmentVariable'
)

/** List an environment's stored variables (secrets masked). */
export const projectListEnvironmentVariablesContract = environmentVariableOps
    .list()
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('id', z.uuid())}/environments/${p('environmentId', z.uuid())}/variables`
        )
    )
    .output(z.object({ variables: z.array(environmentVariableSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Create a variable in an environment. */
export const projectCreateEnvironmentVariableContract = environmentVariableOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/environments/${p('environmentId', z.uuid())}/variables`
            )
            .body(
                z.object({
                    key: environmentVariableKeySchema,
                    value: z.string(),
                    isSecret: z.boolean().default(false),
                    description: z.string().max(500).optional(),
                    category: z.string().max(100).optional(),
                })
            )
    )
    .output(environmentVariableSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Update a variable. Omitting `value` keeps the stored one (the UI never holds a
 * secret's plaintext, so it cannot echo it back); sending `value` replaces it.
 */
export const projectUpdateEnvironmentVariableContract = environmentVariableOps
    .update({ idFieldName: 'variableId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/environments/${p('environmentId', z.uuid())}/variables/${p('variableId', z.uuid())}`
            )
            .body(
                z.object({
                    key: environmentVariableKeySchema.optional(),
                    value: z.string().optional(),
                    isSecret: z.boolean().optional(),
                    description: z.string().max(500).nullable().optional(),
                    category: z.string().max(100).nullable().optional(),
                })
            )
    )
    .output(environmentVariableSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Delete a variable. */
export const projectDeleteEnvironmentVariableContract = environmentVariableOps
    .delete({ idFieldName: 'variableId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/${p('id', z.uuid())}/environments/${p('environmentId', z.uuid())}/variables/${p('variableId', z.uuid())}`
        )
    )
    .output(z.object({ success: z.boolean(), message: z.string() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The resolution read: one row per key, with the layer that won.
 *
 * Precedence is service > environment > project. `serviceId` is optional — without
 * it the answer is the environment's own view (project + environment).
 */
export const projectResolveEnvironmentVariablesContract = environmentVariableOps
    .read({ idFieldName: 'environmentId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/${p('id', z.uuid())}/environments/${p('environmentId', z.uuid())}/variables/resolved`
            )
            .query(z.object({ serviceId: z.uuid().optional() }))
    )
    .output(z.object({ variables: z.array(resolvedEnvironmentVariableSchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
