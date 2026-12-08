import z from 'zod/v4'

import {
    builderIdSchema,
    deployStrategySchema,
    providerIdSchema,
    templateEnvironmentSchema,
} from './config.schema'

export const templateCompatibilityStatusSchema = z.enum([
    'compatible',
    'incompatible',
    'unknown',
])
export type TemplateCompatibilityStatus = z.infer<
    typeof templateCompatibilityStatusSchema
>

/**
 * What a node reported about itself (FEAT-004).
 *
 * A missing or null field is `unknown`, never an assumed value. The API only
 * evaluates a requirement against a fact that was actually reported; a template
 * whose requirements cannot be checked is `unknown`, not a fake pass.
 */
export const templateNodeFactsSchema = z.object({
    nodeId: z.string().min(1).optional(),
    /** The container engine's semver, when the node reported it. */
    engineVersion: z.string().nullable().optional(),
    /** `amd64`, `x86_64`, `arm64`, `aarch64`, … — normalised by the evaluator. */
    architecture: z.string().nullable().optional(),
    os: z.string().nullable().optional(),
    /** Image references the node already has locally; null when it did not report. */
    availableImages: z.array(z.string().min(1)).nullable().optional(),
})
export type TemplateNodeFacts = z.infer<typeof templateNodeFactsSchema>

export const templateCompatibilityCheckSchema = z.object({
    id: z.string().min(1),
    /** The requirement family this check evaluated. */
    dimension: z.enum([
        'provider',
        'build',
        'deploy',
        'environment',
        'architecture',
        'engine',
        'image',
        'os',
    ]),
    status: z.enum(['pass', 'fail', 'unknown']),
    title: z.string().min(1),
    detail: z.string().min(1),
})
export type TemplateCompatibilityCheck = z.infer<
    typeof templateCompatibilityCheckSchema
>

export const templateCompatibilityMatrixItemSchema = z.object({
    provider: providerIdSchema,
    buildStrategy: builderIdSchema,
    deployStrategy: deployStrategySchema,
    environments: z.array(templateEnvironmentSchema).min(1),
    supported: z.boolean(),
    reasons: z.array(z.string()).default([]),
})
export type TemplateCompatibilityMatrixItem = z.infer<
    typeof templateCompatibilityMatrixItemSchema
>

export const templateCompatibilityMatrixSchema = z.object({
    generatedAt: z.date(),
    matrix: z.array(templateCompatibilityMatrixItemSchema),
})
export type TemplateCompatibilityMatrix = z.infer<
    typeof templateCompatibilityMatrixSchema
>

export const templateCompatibilityValidationInputSchema = z.object({
    /** Optional: a template-specific check loads the row's declared requirements. */
    templateId: z.uuid().optional(),
    provider: providerIdSchema.optional(),
    buildStrategy: builderIdSchema.optional(),
    deployStrategy: deployStrategySchema.optional(),
    environment: templateEnvironmentSchema.optional(),
    /** The node the template would run on. Absent facts stay unknown. */
    target: templateNodeFactsSchema.optional(),
    templateIds: z
        .object({
            providerTemplateId: z.uuid().optional(),
            buildTemplateId: z.uuid().optional(),
            deployTemplateId: z.uuid().optional(),
            routeTemplateId: z.uuid().optional(),
            previewTemplateId: z.uuid().optional(),
            dependencyTemplateId: z.uuid().optional(),
        })
        .optional(),
})
export type TemplateCompatibilityValidationInput = z.infer<
    typeof templateCompatibilityValidationInputSchema
>

export const templateCompatibilityValidationResultSchema = z.object({
    /** True only when every declared requirement passed. `unknown` is not compatible. */
    compatible: z.boolean(),
    status: templateCompatibilityStatusSchema,
    /** Why a check failed. Empty for a compatible or unknown answer. */
    reasons: z.array(z.string()).default([]),
    /** What could not be evaluated because the node did not report the fact. */
    warnings: z.array(z.string()).default([]),
    checks: z.array(templateCompatibilityCheckSchema).default([]),
    evaluated: z.object({
        provider: providerIdSchema.optional(),
        buildStrategy: builderIdSchema.optional(),
        deployStrategy: deployStrategySchema.optional(),
        environment: templateEnvironmentSchema.optional(),
        nodeId: z.string().optional(),
    }),
})
export type TemplateCompatibilityValidationResult = z.infer<
    typeof templateCompatibilityValidationResultSchema
>
