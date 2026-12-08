import z from 'zod/v4'

import { templateNodeFactsSchema } from './compatibility.schema'
import { templateConfigSchema } from './config.schema'
import { templateValidationIssueSchema } from './validation.schema'
import { templateKindSchema, templateVersionSchema } from './vocabulary.schema'

export const templateMigrationDirectionSchema = z.enum(['up', 'down'])
export type TemplateMigrationDirection = z.infer<
    typeof templateMigrationDirectionSchema
>

export const templateMigrationOperationSchema = z.object({
    op: z.enum(['set', 'unset', 'rename', 'move', 'merge', 'split']),
    fromPath: z.string().optional(),
    toPath: z.string().optional(),
    value: z.unknown().optional(),
    description: z.string().optional(),
})
export type TemplateMigrationOperation = z.infer<
    typeof templateMigrationOperationSchema
>

export const templateVersionTransformSchema = z.object({
    id: z.string().min(1),
    kind: templateKindSchema.optional(),
    fromVersion: templateVersionSchema,
    toVersion: templateVersionSchema,
    direction: templateMigrationDirectionSchema,
    title: z.string().min(1),
    operations: z.array(templateMigrationOperationSchema).default([]),
    introducesBreakingChange: z.boolean().default(false),
})
export type TemplateVersionTransform = z.infer<
    typeof templateVersionTransformSchema
>

/**
 * One config field the migration changed. `path` is the config path, never a
 * display string, so the console can render the same diff the server computed.
 */
export const templateConfigFieldChangeSchema = z.object({
    path: z.array(z.union([z.string(), z.number()])),
    change: z.enum(['added', 'removed', 'changed']),
    before: z.unknown().optional(),
    after: z.unknown().optional(),
})
export type TemplateConfigFieldChange = z.infer<
    typeof templateConfigFieldChangeSchema
>

export const templateMigrationSafetyCheckSchema = z.object({
    id: z.string().min(1),
    severity: z.enum(['error', 'warning', 'info']),
    status: z.enum(['pass', 'fail', 'skip', 'unknown']),
    title: z.string().min(1),
    message: z.string().min(1),
    remediation: z.string().optional(),
})
export type TemplateMigrationSafetyCheck = z.infer<
    typeof templateMigrationSafetyCheckSchema
>

const templateVersionMigrationBaseInputSchema = z.object({
    templateId: z.uuid(),
    /** The installation being upgraded. When named, its version is checked too. */
    installationId: z.uuid().optional(),
    kind: templateKindSchema,
    direction: templateMigrationDirectionSchema,
    sourceVersion: templateVersionSchema,
    targetVersion: templateVersionSchema,
    sourceConfig: templateConfigSchema,
    /** The node the migrated template would run on; absent facts stay unknown. */
    target: templateNodeFactsSchema.optional(),
    strict: z.boolean().default(true),
})

export const templateVersionMigrationPreviewInputSchema =
    templateVersionMigrationBaseInputSchema
export type TemplateVersionMigrationPreviewInput = z.input<
    typeof templateVersionMigrationPreviewInputSchema
>

export const templateVersionMigrationPreviewResultSchema = z.object({
    canMigrate: z.boolean(),
    /** The one transform when the step is direct; absent for a multi-step chain. */
    selectedTransform: templateVersionTransformSchema.optional(),
    /** Every registered transform the path applies, in order. */
    transforms: z.array(templateVersionTransformSchema).default([]),
    safetyChecks: z.array(templateMigrationSafetyCheckSchema).default([]),
    issues: z.array(templateValidationIssueSchema).default([]),
    migratedConfig: templateConfigSchema.optional(),
    /** The exact config fields that will change, before → after. */
    changes: z.array(templateConfigFieldChangeSchema).default([]),
})
export type TemplateVersionMigrationPreviewResult = z.infer<
    typeof templateVersionMigrationPreviewResultSchema
>

export const templateVersionMigrationApplyInputSchema =
    templateVersionMigrationBaseInputSchema.extend({
        expectedCurrentVersion: templateVersionSchema.optional(),
        dryRun: z.boolean().default(false),
        /**
         * A real apply writes the template and its installations. It must be
         * explicitly confirmed; preview and dry-run never need it.
         */
        confirm: z.boolean().default(false),
    })
export type TemplateVersionMigrationApplyInput = z.input<
    typeof templateVersionMigrationApplyInputSchema
>

export const templateVersionMigrationApplyResultSchema = z.object({
    applied: z.boolean(),
    dryRun: z.boolean(),
    templateId: z.uuid(),
    previousVersion: templateVersionSchema,
    nextVersion: templateVersionSchema,
    selectedTransform: templateVersionTransformSchema.optional(),
    transforms: z.array(templateVersionTransformSchema).default([]),
    safetyChecks: z.array(templateMigrationSafetyCheckSchema).default([]),
    issues: z.array(templateValidationIssueSchema).default([]),
    migratedConfig: templateConfigSchema.optional(),
    changes: z.array(templateConfigFieldChangeSchema).default([]),
    /** Installation provenance rows re-recorded at the target version. */
    installationsUpdated: z.number().int().min(0).default(0),
})
export type TemplateVersionMigrationApplyResult = z.infer<
    typeof templateVersionMigrationApplyResultSchema
>

export const templateVersionMigrationListInputSchema = z.object({
    kind: templateKindSchema.optional(),
    direction: templateMigrationDirectionSchema.optional(),
    fromVersion: templateVersionSchema.optional(),
    toVersion: templateVersionSchema.optional(),
})
export type TemplateVersionMigrationListInput = z.input<
    typeof templateVersionMigrationListInputSchema
>

export const templateLatestVersionSchema = z.object({
    kind: templateKindSchema,
    version: templateVersionSchema,
})
export type TemplateLatestVersion = z.infer<typeof templateLatestVersionSchema>

export const templateVersionMigrationListResultSchema = z.object({
    transforms: z.array(templateVersionTransformSchema),
    /** The newest version the registered transforms reach, per kind. */
    latestVersions: z.array(templateLatestVersionSchema).default([]),
})
export type TemplateVersionMigrationListResult = z.infer<
    typeof templateVersionMigrationListResultSchema
>
