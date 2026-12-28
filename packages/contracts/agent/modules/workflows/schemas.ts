import z from 'zod/v4'

import { jsonObjectSchema } from '../capabilities/schemas'

const deploymentSummarySchema = jsonObjectSchema.describe(
    'A deployment record (release) as returned by the runtime service'
)

const serviceSummarySchema = jsonObjectSchema.describe(
    'A service record as returned by the project service'
)

const environmentSummarySchema = jsonObjectSchema.describe(
    'A project environment as returned by the project service'
)

export const inspectProjectInputSchema = z.object({
    projectId: z
        .uuid()
        .describe('The project id to inspect'),
})

export const inspectProjectOutputSchema = z.object({
    project: jsonObjectSchema,
    services: z.array(serviceSummarySchema),
    environments: z.array(environmentSummarySchema),
    recentDeployments: z.array(deploymentSummarySchema),
    generatedAt: z.string(),
})

export type InspectProjectInput = z.infer<typeof inspectProjectInputSchema>
export type InspectProjectOutput = z.infer<typeof inspectProjectOutputSchema>

export const diagnoseDeploymentInputSchema = z.object({
    deploymentId: z
        .uuid()
        .describe('The deployment (release) id to diagnose'),
    logLimit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .default(50)
        .describe('Maximum number of log lines to inspect (1-200)'),
})

export const deploymentFindingSchema = z.object({
    severity: z.enum(['info', 'warning', 'error']),
    title: z.string(),
    evidence: z.string(),
    nextAction: z.string(),
})

export const diagnoseDeploymentOutputSchema = z.object({
    deployment: deploymentSummarySchema,
    status: z.string(),
    findings: z.array(deploymentFindingSchema),
    logLines: z.number().int().nonnegative(),
    truncated: z.boolean(),
    note: z.string().nullable(),
    generatedAt: z.string(),
})

export type DiagnoseDeploymentInput = z.infer<
    typeof diagnoseDeploymentInputSchema
>
export type DiagnoseDeploymentOutput = z.infer<
    typeof diagnoseDeploymentOutputSchema
>

export const prepareDeploymentInputSchema = z.object({
    serviceId: z.uuid().describe('The service to prepare a deployment for'),
    environmentId: z
        .string()
        .trim()
        .min(1)
        .max(128)
        .optional()
        .describe(
            'Target environment id, slug or name; omitted means the service default (production)'
        ),
    branch: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional()
        .describe('Optional branch to deploy'),
    commitSha: z
        .string()
        .trim()
        .min(4)
        .max(64)
        .optional()
        .describe('Optional commit SHA to deploy'),
    tag: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional()
        .describe('Optional tag to deploy'),
})

export const prepareDeploymentOutputSchema = z.object({
    dryRun: jsonObjectSchema,
    next: z.string(),
    requiresConfirmation: z.literal(true),
    generatedAt: z.string(),
})

export type PrepareDeploymentInput = z.infer<
    typeof prepareDeploymentInputSchema
>
export type PrepareDeploymentOutput = z.infer<
    typeof prepareDeploymentOutputSchema
>
