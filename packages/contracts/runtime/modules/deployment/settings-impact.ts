import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** The artifact severities the impact engine reports (`21-settings-diff-engine.md`). */
export const deploymentImpactSeveritySchema = z.enum([
    'noop',
    'scale',
    'rollout',
    'recreate',
    'route',
    'release',
    'approval',
    'destructive',
])

export const deploymentImpactItemSchema = z.object({
    severity: deploymentImpactSeveritySchema,
    path: z.string(),
    artifact: z.string(),
    explanation: z.string(),
    confirmation: z.boolean().optional(),
    destructive: z.boolean().optional(),
})

export const deploymentSettingsImpactResultSchema = z.object({
    items: z.array(deploymentImpactItemSchema),
})

export type DeploymentSettingsImpactResult = z.output<
    typeof deploymentSettingsImpactResultSchema
>

const ops = standard.zod(
    deploymentSettingsImpactResultSchema,
    'deploymentSettingsImpact'
)

/**
 * Predict a settings change from the specification the deployment would run.
 *
 * The settings patch is applied to the SAVED service and resolved twice with the same resolver
 * the trigger uses, so the preview cannot disagree with a deploy about replicas, limits, health
 * or the runner. Registered before any `/deployments/:param` route.
 */
export const deploymentSettingsImpactContract = ops
    .create()
    .path('/settings-impact')
    .summary('Predict what a settings change will do')
    .input((b) =>
        b.body(
            z.object({
                serviceId: z.uuid(),
                set: z.record(z.string(), z.unknown()).default({}),
                unset: z.array(z.string()).default([]),
            })
        )
    )
    .output(deploymentSettingsImpactResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
