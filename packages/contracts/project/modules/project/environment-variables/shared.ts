import z from 'zod/v4'

import {
    environmentKindSchema,
    variableResolutionStatusSchema,
} from '@deployer/contracts-common'
import { envVariableScopeSchema } from '@deployer/contracts-entities'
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

/**
 * The dynamic/template rule every write shape shares.
 *
 * The full reference GRAMMAR belongs to the resolver; this only refuses shapes
 * that can never resolve, with a message written for the person editing the
 * row. It is deliberately dependency-free (string scans only).
 */
function refineDynamicVariable(
    variable: {
        isDynamic?: boolean | undefined
        template?: string | null | undefined
    },
    ctx: z.RefinementCtx
): void {
    const template = variable.template
    if (variable.isDynamic === true) {
        if (
            template === undefined ||
            template === null ||
            template.trim() === ''
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['template'],
                message:
                    'a dynamic variable needs a template, e.g. "${DATABASE_URL}"',
            })
            return
        }
        if (!hasBalancedReferences(template)) {
            ctx.addIssue({
                code: 'custom',
                path: ['template'],
                message:
                    'a reference starts with ${ and ends with }, and one is unclosed',
            })
            return
        }
        if (/\$\{\{?\s*\}\}?/.test(template)) {
            ctx.addIssue({
                code: 'custom',
                path: ['template'],
                message: 'a reference cannot be empty',
            })
        }
        return
    }
    // `template: null` is the "clear it" signal for a fixed row; a non-empty
    // string is a half-applied switch that would be stored but never resolved.
    if (typeof template === 'string' && template !== '') {
        ctx.addIssue({
            code: 'custom',
            path: ['template'],
            message:
                'a fixed value cannot carry a template; set isDynamic to true',
        })
    }
}

/**
 * Whether every reference brace is closed, in BOTH accepted spellings:
 * `${ … }` (the editor's form) and `${{ … }}` (the build-arg form). Double
 * braces are scanned first so `${{` is not counted again as a single `${`, and
 * `}}` is not counted as two `}`. A closer with no opener is literal text.
 */
function hasBalancedReferences(template: string): boolean {
    let doubleOpens = 0
    let doubleCloses = 0
    let singleOpens = 0
    let singleCloses = 0
    let index = 0
    while (index < template.length) {
        if (template.startsWith('${{', index)) {
            doubleOpens += 1
            index += 3
            continue
        }
        if (template.startsWith('${', index)) {
            singleOpens += 1
            index += 2
            continue
        }
        if (template.startsWith('}}', index)) {
            doubleCloses += 1
            index += 2
            continue
        }
        if (template[index] === '}') singleCloses += 1
        index += 1
    }
    return (
        (doubleOpens === 0 || doubleOpens === doubleCloses) &&
        (singleOpens === 0 || singleOpens === singleCloses)
    )
}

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
        /** Dynamic variables: `value` is ignored once a template resolves. */
        isDynamic: z.boolean().default(false),
        /** The `${ … }` template; null/absent for a fixed value. */
        template: z.string().min(1).max(4096).nullable().optional(),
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
            // A dynamic row's literal `value` is unused — the template is the
            // source — so `''` is its correct, and only, wire state. Refusing it
            // would make a dynamic secret unsaveable; a blank FIXED secret is
            // still refused because it would be stored and read back masked.
            if (variable.value === '' && !variable.isDynamic) {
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
        refineDynamicVariable(variable, ctx)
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

/**
 * One dependency a dynamic row's template reads.
 *
 * Mirrors the `environment_variables.references` jsonb column exactly, and is
 * stored in first-appearance order so the editor can explain a resolved value
 * without re-parsing the template.
 */
export const environmentVariableReferenceSchema = z.object({
    type: z.enum(['project', 'service', 'environment', 'database']),
    id: z.string(),
    property: z.string(),
    path: z.string().optional(),
})
export type EnvironmentVariableReference = z.infer<
    typeof environmentVariableReferenceSchema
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
    // ── Dynamic variables ───────────────────────────────────────────────────
    // A dynamic row resolves its `${ … }` (or `${{ … }}`) template server-side.
    // The RESOLVED VALUE is never one of these fields: it is encrypted at rest
    // and is usually the credential itself, so it stays on the server and only
    // reaches a workload. The editor gets the template, the outcome and a mask
    // instead — enough to say "failed, missing DB_PASS" without the secret.
    isDynamic: z.boolean(),
    /** The `${ … }` template; null for a fixed value. */
    template: z.string().nullable(),
    resolutionStatus: variableResolutionStatusSchema,
    resolutionError: z.string().nullable(),
    /** ISO timestamp of the last successful resolution, null when never resolved. */
    lastResolved: z.string().nullable(),
    /** The dependency list, in first-appearance order. */
    references: z.array(environmentVariableReferenceSchema),
    /** Display-only placeholder for a resolved value; NEVER the value itself. Null when unresolved or when the value is not readable. */
    maskedResolved: z.string().nullable(),
    /** A resolved value exists, whether or not it is readable. */
    hasResolvedValue: z.boolean(),
    // ── Secret generations ──────────────────────────────────────────────────
    // A secret row keeps the active generation plus, after a rotation, the
    // previous one until the next successful deployment of its scope. Neither
    // value is returned; the version numbers are what the editor shows.
    secretVersion: z.number().int().positive(),
    previousVersion: z.number().int().positive().nullable(),
    /** A previous generation is retained (the overlap window is open). */
    hasPreviousValue: z.boolean(),
    /** Same fact as `hasPreviousValue`, named for the rotation banner. */
    rotationPending: z.boolean(),
    /** When the active generation replaced the previous one. */
    rotatedAt: z.string().nullable(),
    /**
     * Credential shapes found in a NON-secret value. Empty for a normal row; a
     * legacy row pasted before scanning existed can carry one, and the read
     * model redacts it (`value` is null) while this explains why.
     */
    scanFindings: z.array(
        z.object({
            provider: z.string(),
            label: z.string(),
            confidence: z.enum(['high', 'medium', 'low']),
        })
    ),
    /** True when the stored literal matched a credential shape and was withheld. */
    valueRedacted: z.boolean(),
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
 * not exist yet. A secret still may not be the mask sentinel, and a FIXED
 * secret may not be empty — either would be stored as the value and then read
 * back masked, hiding the corruption forever. A dynamic row is exempt from the
 * empty rule: its literal is unused, the template is the source.
 */
export const environmentVariableCreateInputSchema = z
    .object({
        key: envVariableKeySchema,
        /** A service id scopes the row to that service; absent/null = environment layer. */
        serviceId: z.uuid().nullable().optional(),
        value: z.string(),
        isSecret: z.boolean().default(false),
        description: z.string().max(500).optional(),
        /** Dynamic variables: `value` is ignored once a template resolves. */
        isDynamic: z.boolean().default(false),
        /** The `${ … }` template; null/absent for a fixed value. */
        template: z.string().min(1).max(4096).nullable().optional(),
    })
    .strict()
    .superRefine((variable, ctx) => {
        refineDynamicVariable(variable, ctx)
        if (!variable.isSecret) return
        if (variable.value === MASKED_ENV_VALUE) {
            ctx.addIssue({
                code: 'custom',
                path: ['value'],
                message:
                    'a secret cannot be the mask sentinel; send the real value',
            })
        }
        // A dynamic row's literal `value` is unused — the template is the source
        // — so `''` is its correct, and only, wire state. Refusing it would make
        // a dynamic secret uncreatable; a blank FIXED secret is still refused.
        if (variable.value === '' && !variable.isDynamic) {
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
        /** Dynamic variables: `value` is ignored once a template resolves. */
        isDynamic: z.boolean().optional(),
        /** The `${ … }` template; null clears it for a fixed row. */
        template: z.string().min(1).max(4096).nullable().optional(),
    })
    .strict()
    .superRefine((variable, ctx) => {
        refineDynamicVariable(variable, ctx)
        // A patch may omit `isSecret`; the service owns the current row then.
        // When the caller DOES say it is a secret, the trust boundary applies.
        if (variable.isSecret === true && variable.value !== undefined) {
            if (variable.value === MASKED_ENV_VALUE) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['value'],
                    message:
                        'a secret cannot be the mask sentinel; omit the value to keep the stored one',
                })
            }
            // A dynamic row's literal `value` is unused — the template is the
            // source — so `''` is its correct, and only, wire state. The
            // exemption needs an EXPLICIT `isDynamic: true`: a partial patch may
            // target an already-dynamic row, and only the service knows that.
            if (variable.value === '' && variable.isDynamic !== true) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['value'],
                    message:
                        'a secret cannot be empty; send a value, or omit it to keep the stored one',
                })
            }
        }
    })
export type EnvironmentVariableUpdateInput = z.infer<
    typeof environmentVariableUpdateInputSchema
>

/**
 * Rotate a secret row: store a new generation and keep the previous one until
 * the next successful deployment of its scope.
 *
 * Only a secret fixed row can rotate. A dynamic row's value is its template, and
 * rotating that would change what the row MEANS, not just its credential.
 */
export const environmentVariableRotateInputSchema = z
    .object({
        value: z.string().min(1).max(65_536),
        /**
         * Replace a still-pending previous generation instead of keeping it.
         * The editor offers this when the operator rotates twice before the
         * service has redeployed; the older generation is then unreachable.
         */
        retirePrevious: z.boolean().optional(),
    })
    .strict()
export type EnvironmentVariableRotateInput = z.infer<
    typeof environmentVariableRotateInputSchema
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
