import z from 'zod/v4'

import { templateCompatibilityValidationResultSchema } from './compatibility.schema'
import {
    builderIdSchema,
    deployStrategySchema,
    providerIdSchema,
    templateEnvironmentSchema,
} from './config.schema'
import { templateCreateInputSchema } from './templates.schema'
import { templateKindSchema } from './vocabulary.schema'

export const templateValidationIssueSeveritySchema = z.enum([
    'error',
    'warning',
    'info',
])
export type TemplateValidationIssueSeverity = z.infer<
    typeof templateValidationIssueSeveritySchema
>

export const templateValidationIssueSchema = z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    severity: templateValidationIssueSeveritySchema,
    path: z.array(z.union([z.string(), z.number()])).default([]),
    kind: templateKindSchema.optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
})
export type TemplateValidationIssue = z.infer<
    typeof templateValidationIssueSchema
>

export const templateSemanticValidationContextSchema = z.object({
    provider: providerIdSchema.optional(),
    buildStrategy: builderIdSchema.optional(),
    deployStrategy: deployStrategySchema.optional(),
    environment: templateEnvironmentSchema.optional(),
    strict: z.boolean().default(true),
})
export type TemplateSemanticValidationContext = z.infer<
    typeof templateSemanticValidationContextSchema
>

export const templateValidationInputSchema = z.object({
    /**
     * The candidate is deliberately UNTYPED: `validate` exists to report what is
     * wrong with it, so the boundary must not reject it first.
     */
    template: z.unknown(),
    context: templateSemanticValidationContextSchema.optional(),
})
export type TemplateValidationInput = z.infer<
    typeof templateValidationInputSchema
>

export const templateValidationResultSchema = z.object({
    valid: z.boolean(),
    structuralValid: z.boolean(),
    semanticValid: z.boolean(),
    issues: z.array(templateValidationIssueSchema).default([]),
    normalizedTemplate: z.lazy(() => templateCreateInputSchema).optional(),
})
export type TemplateValidationResult = z.infer<
    typeof templateValidationResultSchema
>

export const templateSetValidationInputSchema = z.object({
    /** Untyped for the same reason as `template`: the call REPORTS what is wrong. */
    templates: z
        .object({
            provider: z.unknown().optional(),
            build: z.unknown().optional(),
            deploy: z.unknown().optional(),
            route: z.unknown().optional(),
            preview: z.unknown().optional(),
            dependency: z.unknown().optional(),
            app: z.unknown().optional(),
            database: z.unknown().optional(),
        })
        .partial(),
    context: templateSemanticValidationContextSchema.optional(),
})
export type TemplateSetValidationInput = z.infer<
    typeof templateSetValidationInputSchema
>

export const templateSetValidationResultSchema = z.object({
    valid: z.boolean(),
    issues: z.array(templateValidationIssueSchema).default([]),
    compatibility: templateCompatibilityValidationResultSchema.optional(),
    byKind: z.object({
        provider: templateValidationResultSchema.optional(),
        build: templateValidationResultSchema.optional(),
        deploy: templateValidationResultSchema.optional(),
        route: templateValidationResultSchema.optional(),
        preview: templateValidationResultSchema.optional(),
        dependency: templateValidationResultSchema.optional(),
        app: templateValidationResultSchema.optional(),
        database: templateValidationResultSchema.optional(),
    }),
})
export type TemplateSetValidationResult = z.infer<
    typeof templateSetValidationResultSchema
>
