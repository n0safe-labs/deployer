import z from 'zod/v4'

import { githubDeploymentStrategySchema } from '@deployer/contracts-common'

/**
 * A project's deployment rule: which webhook events deploy, preview or skip.
 *
 * The table behind it is `github_deployment_rules` (it predates the provider
 * abstraction and also carries GitLab-shaped rows); the contract keeps the
 * provider-neutral name the UI uses.
 */
export const deploymentRuleEventSchema = z.enum([
    'push',
    'pull_request',
    'tag',
])

export const deploymentRuleActionSchema = z.enum(['deploy', 'preview', 'skip'])

export const deploymentRulePathConditionsSchema = z.object({
    include: z.array(z.string().min(1)).default([]),
    exclude: z.array(z.string().min(1)).default([]),
    requireAll: z.boolean().default(false),
})

export const deploymentRuleSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    name: z.string().min(1),
    description: z.string().nullable(),
    priority: z.number().int(),
    isActive: z.boolean(),
    event: deploymentRuleEventSchema,
    branchPattern: z.string().nullable(),
    tagPattern: z.string().nullable(),
    pathConditions: deploymentRulePathConditionsSchema.nullable(),
    customCondition: z.string().nullable(),
    action: deploymentRuleActionSchema,
    deploymentStrategy: githubDeploymentStrategySchema.nullable(),
    customStrategyScript: z.string().nullable(),
    bypassCache: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type DeploymentRule = z.infer<typeof deploymentRuleSchema>

const deploymentRuleWriteShape = {
    name: z.string().min(1).max(200),
    description: z.string().nullable().optional(),
    priority: z.number().int().min(0).optional(),
    isActive: z.boolean().optional(),
    event: deploymentRuleEventSchema,
    branchPattern: z.string().min(1).nullable().optional(),
    tagPattern: z.string().min(1).nullable().optional(),
    pathConditions: deploymentRulePathConditionsSchema.nullable().optional(),
    customCondition: z.string().nullable().optional(),
    action: deploymentRuleActionSchema,
    deploymentStrategy: githubDeploymentStrategySchema.nullable().optional(),
    customStrategyScript: z.string().nullable().optional(),
    bypassCache: z.boolean().optional(),
} as const

export const deploymentRuleCreateSchema = z.object(deploymentRuleWriteShape)

export const deploymentRuleUpdateSchema = z
    .object(deploymentRuleWriteShape)
    .partial()

export type DeploymentRuleCreateInput = z.infer<
    typeof deploymentRuleCreateSchema
>
export type DeploymentRuleUpdateInput = z.infer<
    typeof deploymentRuleUpdateSchema
>
