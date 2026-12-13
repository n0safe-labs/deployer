import z from 'zod/v4'

import { environmentKindSchema } from '@deployer/contracts-common'

import {
    manifestApplyResultSchema,
    manifestChangeSchema,
    manifestDriftSchema,
    manifestPlanSchema,
    manifestPlanSummarySchema,
} from '../manifest/schemas'

import { declarativeDiagnosticListSchema } from './diagnostics'

/**
 * The declarative surface's own schemas.
 *
 * The manifest module already owns the project model (`deployerManifestSchema`)
 * and the diff/apply/drift shapes. This file REUSES those and adds only what the
 * declarative screen needs: typed diagnostics, a secret registry, durable
 * history, and the environment matrix. There is no second manifest schema.
 */

/** The name in `secret://<name>`: lowercase, one segment, 1–64 chars. */
export const declarativeSecretNamePattern = /^[a-z0-9][a-z0-9._-]{0,63}$/
export const declarativeSecretNameSchema = z
    .string()
    .regex(
        declarativeSecretNamePattern,
        'use lowercase letters, digits, dots, dashes and underscores (max 64)'
    )

/** One referenced secret, with the services that use it. */
export const declarativeSecretReferenceSchema = z.object({
    name: declarativeSecretNameSchema,
    /** `secret://<name>`. */
    ref: z.string().min(1),
    /** SHA-256 of the value at plan time; null when the value is absent. */
    hash: z.string().nullable(),
    present: z.boolean(),
    usedBy: z.array(z.string()),
})
export type DeclarativeSecretReference = z.infer<
    typeof declarativeSecretReferenceSchema
>

/**
 * The subset persisted in `declarative_plans.secret_references`: a history row
 * does not need `usedBy`, and storing it would widen the row for no reader.
 */
export const declarativeStoredSecretReferenceSchema = z.object({
    name: declarativeSecretNameSchema,
    ref: z.string().min(1),
    hash: z.string().nullable(),
    present: z.boolean(),
})
export type DeclarativeStoredSecretReference = z.infer<
    typeof declarativeStoredSecretReferenceSchema
>

/**
 * A plan plus the typed diagnostics and the secret refs it resolved. Built from
 * the manifest plan's own fields rather than copied, so the two cannot drift.
 */
export const declarativePlanSchema = z.object({
    ...manifestPlanSchema.shape,
    diagnostics: declarativeDiagnosticListSchema,
    secretReferences: z.array(declarativeSecretReferenceSchema),
    plannedAt: z.string(),
})
export type DeclarativePlan = z.infer<typeof declarativePlanSchema>

export const declarativeApplyResultSchema = z.object({
    ...manifestApplyResultSchema.shape,
    diagnostics: declarativeDiagnosticListSchema,
})
export type DeclarativeApplyResult = z.infer<
    typeof declarativeApplyResultSchema
>

export const declarativeSecretDriftSchema = z.object({
    name: declarativeSecretNameSchema,
    ref: z.string().min(1),
    changed: z.boolean(),
    hash: z.string().nullable(),
})
export type DeclarativeSecretDrift = z.infer<
    typeof declarativeSecretDriftSchema
>

export const declarativeDriftSchema = z.object({
    ...manifestDriftSchema.shape,
    diagnostics: declarativeDiagnosticListSchema,
    secretDrift: z.array(declarativeSecretDriftSchema),
})
export type DeclarativeDrift = z.infer<typeof declarativeDriftSchema>

/**
 * One row of the plan/apply history. Changes are manifest changes (field names
 * and redacted placeholders), diagnostics are typed, and secret refs carry only
 * name/ref/hash/present.
 */
export const declarativeHistoryEntrySchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    operation: z.enum(['plan', 'apply']),
    status: z.enum(['planned', 'running', 'applied', 'refused', 'failed']),
    actorId: z.string().nullable(),
    actorName: z.string().nullable(),
    manifestHash: z.string().min(1),
    planHash: z.string().min(1),
    expectedPlanHash: z.string().nullable(),
    summary: manifestPlanSummarySchema,
    changes: z.array(manifestChangeSchema),
    diagnostics: declarativeDiagnosticListSchema,
    secretReferences: z.array(declarativeStoredSecretReferenceSchema),
    createdAt: z.string(),
})
export type DeclarativeHistoryEntry = z.infer<
    typeof declarativeHistoryEntrySchema
>

export const declarativeHistoryPageSchema = z.object({
    items: z.array(declarativeHistoryEntrySchema),
    total: z.number().int().nonnegative(),
})
export type DeclarativeHistoryPage = z.infer<
    typeof declarativeHistoryPageSchema
>

export const declarativeHistoryQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
    operation: z.enum(['plan', 'apply']).optional(),
})
export type DeclarativeHistoryQuery = z.infer<
    typeof declarativeHistoryQuerySchema
>

/**
 * A registry binding: the manifest NAME, and the sealed variable row it points
 * at. `ref` is derived (`secret://` + name) so the client never builds it.
 */
export const declarativeSecretBindingSchema = z.object({
    id: z.uuid(),
    name: declarativeSecretNameSchema,
    ref: z.string().min(1),
    environmentId: z.uuid(),
    environmentName: z.string().nullable(),
    variableId: z.uuid(),
    key: z.string(),
    description: z.string().nullable(),
    createdAt: z.string(),
})
export type DeclarativeSecretBinding = z.infer<
    typeof declarativeSecretBindingSchema
>

export const declarativeSecretListSchema = z.object({
    items: z.array(declarativeSecretBindingSchema),
})
export type DeclarativeSecretList = z.infer<typeof declarativeSecretListSchema>

export const declarativeSecretCreateInputSchema = z.object({
    name: declarativeSecretNameSchema,
    environmentId: z.uuid(),
    variableId: z.uuid(),
    description: z.string().max(500).optional(),
})
export type DeclarativeSecretCreateInput = z.infer<
    typeof declarativeSecretCreateInputSchema
>

export const declarativeSecretRemoveResultSchema = z.object({
    name: declarativeSecretNameSchema,
    removed: z.literal(true),
})
export type DeclarativeSecretRemoveResult = z.infer<
    typeof declarativeSecretRemoveResultSchema
>

/** Where a matrix value is needed. */
export const matrixScopeSchema = z.enum(['runtime', 'build', 'both'])
export type MatrixScope = z.infer<typeof matrixScopeSchema>

/** The type a matrix cell's value must satisfy. */
export const matrixValueTypeSchema = z.enum([
    'string',
    'number',
    'boolean',
    'url',
])
export type MatrixValueType = z.infer<typeof matrixValueTypeSchema>

/** The env-var name grammar the platform uses everywhere. */
export const matrixRowKeySchema = z
    .string()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'not a valid environment variable name')

export const matrixRowInputSchema = z.object({
    key: matrixRowKeySchema,
    scope: matrixScopeSchema.default('runtime'),
    required: z.boolean().default(false),
    valueType: matrixValueTypeSchema.default('string'),
    allowedValues: z.array(z.string()).default([]),
    /** A `secret://<name>` binding; the value is not written in the matrix. */
    secretRef: z.string().nullable().optional(),
    /** WRITE-ONLY. A read never returns it; only its hash is exposed. */
    value: z.string().nullable().optional(),
    isSecret: z.boolean().default(false),
    description: z.string().nullable().optional(),
})
export type MatrixRowInput = z.infer<typeof matrixRowInputSchema>

export const matrixCellSchema = z.object({
    environmentId: z.uuid(),
    present: z.boolean(),
    hasValue: z.boolean(),
    /** True for a secret cell: `value` is null and `hash` identifies it. */
    masked: z.boolean(),
    hash: z.string().nullable(),
    /** Null for a secret cell, always. */
    value: z.string().nullable(),
    scope: matrixScopeSchema,
    required: z.boolean(),
    valueType: matrixValueTypeSchema,
    allowedValues: z.array(z.string()),
    secretRef: z.string().nullable(),
    problems: z.array(z.string()),
})
export type MatrixCell = z.infer<typeof matrixCellSchema>

export const matrixEnvironmentSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    /** `!isActive`: a paused environment accepts no new deployments. */
    paused: z.boolean(),
    kind: environmentKindSchema,
})
export type MatrixEnvironment = z.infer<typeof matrixEnvironmentSchema>

export const matrixRowViewSchema = z.object({
    key: z.string(),
    cells: z.array(matrixCellSchema),
})
export type MatrixRowView = z.infer<typeof matrixRowViewSchema>

export const matrixViewSchema = z.object({
    projectId: z.uuid(),
    environments: z.array(matrixEnvironmentSchema),
    rows: z.array(matrixRowViewSchema),
    diagnostics: declarativeDiagnosticListSchema,
    hash: z.string(),
})
export type MatrixView = z.infer<typeof matrixViewSchema>

export const matrixPreviewInputSchema = z.object({
    environmentId: z.uuid(),
    rows: z.array(matrixRowInputSchema),
})
export type MatrixPreviewInput = z.infer<typeof matrixPreviewInputSchema>

export const matrixChangeSchema = z.object({
    key: z.string(),
    action: z.enum(['create', 'update', 'no-op', 'delete-candidate']),
    /** Field NAMES only; a value never appears here. */
    fields: z.array(z.string()).default([]),
})
export type MatrixChange = z.infer<typeof matrixChangeSchema>

export const matrixPreviewSchema = z.object({
    environmentId: z.uuid(),
    hash: z.string(),
    changes: z.array(matrixChangeSchema),
    diagnostics: declarativeDiagnosticListSchema,
    view: matrixViewSchema,
})
export type MatrixPreview = z.infer<typeof matrixPreviewSchema>

export const matrixSaveInputSchema = matrixPreviewInputSchema.extend({
    /** The `hash` of the preview the operator approved. */
    expectedHash: z.string().min(1),
})
export type MatrixSaveInput = z.infer<typeof matrixSaveInputSchema>

export const matrixCopyInputSchema = z.object({
    fromEnvironmentId: z.uuid(),
    toEnvironmentId: z.uuid(),
    /** Omit to copy every key the source declares. */
    keys: z.array(matrixRowKeySchema).optional(),
    dryRun: z.boolean().default(true),
})
export type MatrixCopyInput = z.infer<typeof matrixCopyInputSchema>

export const matrixCopyResultSchema = matrixPreviewSchema.extend({
    copied: z.number().int().nonnegative(),
})
export type MatrixCopyResult = z.infer<typeof matrixCopyResultSchema>
