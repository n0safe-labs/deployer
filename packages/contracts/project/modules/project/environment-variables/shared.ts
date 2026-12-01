import z from 'zod/v4'

import { envVariableScopeSchema } from '@deployer/contracts-entities'
import { environmentKindSchema } from '@deployer/contracts-common'
import { standard } from '@deployer/orpc-utils'

import { manifestEnvEntrySchema } from '../../manifest/schemas'

/**
 * PER-ENVIRONMENT VARIABLES (PROJ-024 / EFF-258 / PROJ-034).
 *
 * Precedence, lowest to highest: project defaults → dependency links →
 * environment → shared groups → service → preview. A key is emitted once; the
 * highest layer that sets it wins. Secret values never leave the server: a
 * masked entry carries `ref` + `hash`, never `value`.
 *
 * A row may carry a PREVIEW scope (PROJ-034): `previewValue` replaces `value`
 * when the target environment is a preview, and `isPreview` marks a row that
 * only previews receive. Neither is ever applied to a stable environment, and a
 * fork preview may receive nothing but preview-only rows.
 */

/** Which layer produced the winning value of a key. */
export const envVariableSourceSchema = z.enum([
    'project',
    'dependency',
    'environment',
    'group',
    'service',
    'preview',
])
export type EnvVariableSource = z.infer<typeof envVariableSourceSchema>

/** Environment key validity (a POSIX-style identifier, no leading digit). */
export const envVariableKeySchema = z
    .string()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'not a valid environment variable name')

/**
 * One resolved variable.
 *
 * - `value` is null whenever the entry is a secret or a dependency reference.
 * - `ref` names the stable source (`env:<variableId>` / `dep:<service>:<field>`).
 * - `hash` is the sha256 of the underlying value: a manifest can compare two
 *   resolutions without carrying the value.
 */
export const resolvedEnvVariableSchema = z.object({
    key: z.string(),
    source: envVariableSourceSchema,
    isSecret: z.boolean(),
    /**
     * PROJ-025: `runtime` (default) or `both`. A `build`-only variable is not in
     * this projection at all — it reaches the builder, never the workload.
     */
    scope: envVariableScopeSchema,
    value: z.string().nullable(),
    ref: z.string().nullable(),
    /** Display-only, safe to render. */
    masked: z.string(),
    hash: z.string(),
    /**
     * The same entry in the manifest vocabulary (`@deployer/project-contracts`
     * owns that schema): a literal only when the value is safe to write,
     * `{ sync: false }` for secrets and computed dependency refs.
     */
    manifest: manifestEnvEntrySchema,
})
export type ResolvedEnvVariable = z.infer<typeof resolvedEnvVariableSchema>

/** A key that did not resolve (absent or empty) — reported, never dropped. */
export const unresolvedEnvVariableSchema = z.object({
    key: z.string(),
    /** Whether the caller declared this key required. */
    required: z.boolean(),
    reason: z.enum(['absent', 'empty', 'unresolved_reference']),
    detail: z.string().nullable(),
})
export type UnresolvedEnvVariable = z.infer<typeof unresolvedEnvVariableSchema>

export const resolvedEnvironmentSchema = z.object({
    environmentId: z.uuid(),
    environmentName: z.string(),
    environmentKind: environmentKindSchema,
    /** The service is linked to this environment (membership row exists). */
    linked: z.boolean(),
    /** The link is enabled; a disabled link will not deploy. */
    enabled: z.boolean(),
    /** The environment is paused (`is_active = false`). */
    paused: z.boolean(),
    /** Layers that actually contributed a key, in precedence order. */
    layers: z.array(envVariableSourceSchema),
    entries: z.array(resolvedEnvVariableSchema),
    missing: z.array(unresolvedEnvVariableSchema),
    /** sha256 over the sorted `key + (value ?? ref)` pairs — manifest-safe. */
    hash: z.string(),
})
export type ResolvedEnvironment = z.infer<typeof resolvedEnvironmentSchema>

/**
 * The sentinel a secret value is replaced with on the wire. It is part of the
 * contract, not an app detail: a client echoes it back for a secret it did not
 * edit, and it must never be persisted as a value.
 */
export const MASKED_ENV_VALUE = '***'

/** One editable environment-layer variable (values are write-only for secrets). */
export const environmentVariableInputSchema = z
    .object({
        key: envVariableKeySchema,
        /** A service id scopes the row to that service; absent/null = environment layer. */
        serviceId: z.uuid().nullable().optional(),
        /** `null` keeps the stored value (required for an unreadable secret). */
        value: z.string().nullable(),
        isSecret: z.boolean().default(false),
        /**
         * PROJ-034: the value a PREVIEW deployment gets instead of `value`.
         * `null` keeps the stored override (the only way to keep a secret's,
         * whose value is never returned), `''` removes the override.
         */
        previewValue: z.string().nullable().optional(),
        /** PROJ-034: only preview environments receive this variable. */
        isPreview: z.boolean().default(false),
        description: z.string().max(2000).nullable().optional(),
    })
    .strict()
    .superRefine((variable, ctx) => {
        if (variable.isSecret && variable.value !== null) {
            // A clear-text secret must never be written: the sentinel is not a
            // value, and an empty secret would be stored (and read back) unmasked.
            if (variable.value === MASKED_ENV_VALUE) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['value'],
                    message:
                        'a secret cannot be the mask sentinel; send null to keep the stored value',
                })
            }
            if (variable.value === '') {
                ctx.addIssue({
                    code: 'custom',
                    path: ['value'],
                    message:
                        'a secret cannot be empty; send a value, or null to keep the stored one',
                })
            }
        }
        // PROJ-034: the same rule for the preview override. An empty preview
        // override is the "remove" signal, never a value, so only the sentinel
        // is refused here.
        if (
            variable.previewValue !== null &&
            variable.previewValue !== undefined &&
            variable.previewValue === MASKED_ENV_VALUE
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['previewValue'],
                message:
                    'a preview value cannot be the mask sentinel; send null to keep the stored value or an empty string to remove it',
            })
        }
    })
export type EnvironmentVariableInput = z.infer<
    typeof environmentVariableInputSchema
>

export const updateEnvironmentVariablesInputSchema = z
    .object({
        /**
         * The complete environment layer for this environment. Keys absent from
         * the list are removed — this is a replace, not a merge.
         */
        variables: z.array(environmentVariableInputSchema),
    })
    .strict()
export type UpdateEnvironmentVariablesInput = z.infer<
    typeof updateEnvironmentVariablesInputSchema
>

/** Read model of the environment layer (secrets masked). */
export const environmentVariableEntrySchema = z.object({
    /** `null` = environment layer; a service id = that service's override. */
    serviceId: z.uuid().nullable(),
    /**
     * The ROW's identity. The web edits one variable at a time
     * (`updateEnvironmentVariable` / `deleteEnvironmentVariable`), so a list
     * entry without an id cannot be addressed — the key is only unique within
     * the environment, not stable across a rename.
     */
    id: z.uuid(),
    key: z.string(),
    isSecret: z.boolean(),
    value: z.string().nullable(),
    ref: z.string(),
    masked: z.string(),
    /** True when a value is stored, whether or not it may be read back. */
    hasValue: z.boolean(),
    description: z.string().nullable(),
    /**
     * PROJ-034: the preview override (`null` when unset, and always `null` for
     * a secret, whose material is never returned).
     */
    previewValue: z.string().nullable(),
    /** A preview override exists, whether or not it may be read back. */
    hasPreviewValue: z.boolean(),
    /** Only preview environments receive this variable. */
    isPreview: z.boolean(),
})
export type EnvironmentVariableEntry = z.infer<
    typeof environmentVariableEntrySchema
>

export const environmentVariableListSchema = z.object({
    environmentId: z.uuid(),
    variables: z.array(environmentVariableEntrySchema),
})
export type EnvironmentVariableList = z.infer<
    typeof environmentVariableListSchema
>

export const serviceEnvironmentResolveOutputSchema = z.object({
    serviceId: z.uuid(),
    /** One entry per environment of the project, in `createdAt` order. */
    environments: z.array(resolvedEnvironmentSchema),
})
export type ServiceEnvironmentResolveOutput = z.infer<
    typeof serviceEnvironmentResolveOutputSchema
>

// ---------------------------------------------------------------------------
// PER-ROW WRITES (the editor's unit of change)
// ---------------------------------------------------------------------------
// The bulk PUT above replaces the whole environment, so two people editing
// different rows concurrently would each erase the other's change. The web
// edits ONE row by `variableId`; these are that row's create/update bodies.

/**
 * A new row. `value` is required: there is nothing to keep for a key that does
 * not exist yet. A secret still may not be the mask sentinel or empty — the same
 * trust-boundary rule as the bulk input, because either would be stored as the
 * value and then read back masked, hiding the corruption forever.
 */
export const environmentVariableCreateInputSchema = z
    .object({
        key: envVariableKeySchema,
        /** A service id scopes the row to that service; absent/null = environment layer. */
        serviceId: z.uuid().nullable().optional(),
        value: z.string(),
        isSecret: z.boolean().default(false),
        description: z.string().max(500).optional(),
    })
    .strict()
    .superRefine((variable, ctx) => {
        if (!variable.isSecret) return
        if (variable.value === MASKED_ENV_VALUE) {
            ctx.addIssue({
                code: 'custom',
                path: ['value'],
                message:
                    'a secret cannot be the mask sentinel; send the real value',
            })
        }
        if (variable.value === '') {
            ctx.addIssue({
                code: 'custom',
                path: ['value'],
                message: 'a secret cannot be empty; send the real value',
            })
        }
    })
export type EnvironmentVariableCreateInput = z.infer<
    typeof environmentVariableCreateInputSchema
>

/**
 * A patch. An absent `value` keeps the stored one — the client never holds a
 * secret's plaintext, so "leave the field empty" must not mean "erase it".
 */
export const environmentVariableUpdateInputSchema = z
    .object({
        key: envVariableKeySchema.optional(),
        value: z.string().optional(),
        isSecret: z.boolean().optional(),
        description: z.string().max(500).nullable().optional(),
    })
    .strict()
export type EnvironmentVariableUpdateInput = z.infer<
    typeof environmentVariableUpdateInputSchema
>

/**
 * Which layer produced a value in the ENVIRONMENT's own view.
 *
 * Only the three layers this read merges. The richer projection (dependency,
 * group, preview) is `resolveServiceEnvironmentVariables`, which needs a
 * service and a preview graph; this one answers "why does this environment
 * differ from the project?" for the editor's source column.
 */
export const environmentVariableSourceSchema = z.enum([
    'project',
    'environment',
    'service',
])
export type EnvironmentVariableSource = z.infer<
    typeof environmentVariableSourceSchema
>

export const resolvedEnvironmentVariableSchema = z.object({
    key: z.string(),
    value: z.string().nullable(),
    isSecret: z.boolean(),
    source: environmentVariableSourceSchema,
})
export type ResolvedEnvironmentVariable = z.infer<
    typeof resolvedEnvironmentVariableSchema
>

/** The entity ops of a single environment-layer row. */
export const environmentVariableOps = standard.zod(
    environmentVariableEntrySchema,
    'environmentVariable'
)
