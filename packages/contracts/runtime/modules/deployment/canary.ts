import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The canary/blue-green ramp a runner publishes while both versions are live.
 *
 * The runner writes this window into the deployment row's metadata; the platform
 * ingress reads it and sends the weighted share to the new container/service.
 * Promote and abort are commands the same row carries, so a control can reach a
 * run without a second channel.
 */
export const deploymentCanaryStateSchema = z.enum([
    'ramping',
    'promoted',
    'aborted',
])
export type DeploymentCanaryState = z.infer<typeof deploymentCanaryStateSchema>

export const deploymentCanaryWindowSchema = z.object({
    oldContainerName: z.string().min(1),
    newContainerName: z.string().min(1),
    oldWeight: z.number().int().min(0).max(100),
    newWeight: z.number().int().min(0).max(100),
    /** The step being observed; absent on a window written before steps existed. */
    step: z.number().int().min(0).optional(),
    totalSteps: z.number().int().min(1).optional(),
    /** The requested weight of this step, 100 included. */
    requestedWeight: z.number().int().min(1).max(100).optional(),
    state: deploymentCanaryStateSchema.optional(),
    startedAt: z.string().optional(),
    updatedAt: z.string().optional(),
    until: z.string(),
})
export type DeploymentCanaryWindow = z.infer<
    typeof deploymentCanaryWindowSchema
>

export const deploymentCanaryControlSchema = z.object({
    action: z.enum(['promote', 'abort']),
    requestedAt: z.string(),
})
export type DeploymentCanaryControl = z.infer<
    typeof deploymentCanaryControlSchema
>

/** The screen-shaped state of one running ramp. */
export const deploymentCanaryStatusSchema = z.object({
    deploymentId: z.uuid(),
    state: deploymentCanaryStateSchema,
    step: z.number().int().min(0),
    totalSteps: z.number().int().min(1),
    /** The new version's share of traffic at this step. */
    weight: z.number().int().min(0).max(100),
    oldWeight: z.number().int().min(0).max(100),
    oldContainerName: z.string(),
    newContainerName: z.string(),
    startedAt: z.string().nullable(),
    updatedAt: z.string().nullable(),
    until: z.string(),
    canPromote: z.boolean(),
    canAbort: z.boolean(),
})
export type DeploymentCanaryStatus = z.infer<
    typeof deploymentCanaryStatusSchema
>

export const deploymentCanaryControlOutputSchema = z.object({
    deploymentId: z.uuid(),
    action: z.enum(['promote', 'abort']),
    state: deploymentCanaryStatusSchema,
})
export type DeploymentCanaryControlOutput = z.infer<
    typeof deploymentCanaryControlOutputSchema
>

const deploymentCanaryPromoteOps = standard.zod(
    deploymentCanaryControlOutputSchema,
    'deploymentCanaryPromote'
)
const deploymentCanaryAbortOps = standard.zod(
    deploymentCanaryControlOutputSchema,
    'deploymentCanaryAbort'
)

/** Let the ramp continue to its next step now instead of waiting for the pause. */
export const deploymentCanaryPromoteContract = deploymentCanaryPromoteOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/canary/promote`)
            .body(
                z.object({ reason: z.string().max(500).optional() }).optional()
            )
    )
    .output(deploymentCanaryControlOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Stop the ramp, remove the new version and leave the previous one serving. */
export const deploymentCanaryAbortContract = deploymentCanaryAbortOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/canary/abort`)
            .body(
                z.object({ reason: z.string().max(500).optional() }).optional()
            )
    )
    .output(deploymentCanaryControlOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
