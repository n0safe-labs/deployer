import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * D01 Feature 2 — replica scale preview.
 *
 * The read-only counterpart of `deploymentScaleContract` (crud.ts): given a
 * service and a target replica count, it answers what the real scale path
 * would do — current count, environment bounds, autoscaling ceiling,
 * project-quota verdict, node-capacity headroom and whether scale-to-zero
 * is declared — without writing anything. Unknown engine data is a null
 * with a stated reason, never a fabricated number, and a refusal is the
 * same typed code and sentence the apply path throws.
 *
 * DECLARATION ORDER (for the router in index.ts and the controller):
 * declare `scalePreview` BEFORE `trigger` (`POST /deployments/:serviceId`),
 * beside `dryRun` and `scale`. The `/scale-preview` suffix cannot be
 * captured by the bare `/:serviceId` trigger route, but declaring the
 * literal sibling first — the same rule `reconcileOrphans` documents — keeps
 * the param route from ever shadowing it.
 */

export const deploymentScaleRefusalCodeSchema = z.enum([
    'service_draft',
    'no_successful_deployment',
    'non_swarm_service',
    'quota_exceeded',
    'environment_paused',
    'below_environment_minimum',
    'above_environment_maximum',
    'above_autoscale_ceiling',
    'scale_to_zero_not_declared',
    'capacity_exceeded',
])
export type DeploymentScaleRefusalCode = z.infer<
    typeof deploymentScaleRefusalCodeSchema
>

export const deploymentScaleCapacitySchema = z.object({
    /** `known` only when node totals, other services' reservations and per-replica limits were all read from the engine. */
    status: z.enum(['known', 'unknown']),
    /** Null when unknown: headroom was not measured, not assumed. */
    fits: z.boolean().nullable(),
    reason: z.string(),
    eligibleNodeCount: z.number().int().nonnegative().nullable(),
    totalCpuNanoCpus: z.number().int().nonnegative().nullable(),
    projectedCpuNanoCpus: z.number().int().nonnegative().nullable(),
    totalMemoryBytes: z.number().int().nonnegative().nullable(),
    projectedMemoryBytes: z.number().int().nonnegative().nullable(),
})
export type DeploymentScaleCapacity = z.infer<
    typeof deploymentScaleCapacitySchema
>

export const deploymentScalePreviewOutputSchema = z.object({
    serviceId: z.uuid(),
    /** The live swarm service's name, or null when the service has no successful swarm deployment. */
    serviceName: z.string().nullable(),
    /** Desired count from swarm inspect; null+`currentReplicasReason` when the engine reports none. */
    currentReplicas: z.number().int().nonnegative().nullable(),
    currentReplicasReason: z.string().nullable(),
    targetReplicas: z.number().int().min(0).max(100),
    /** The environment the latest successful deployment resolved to, or null when it names none known. */
    environment: z.string().nullable(),
    /** The environment's healthy minimum replica count (effective.replicas.min), or null when unresolved. */
    environmentMinReplicas: z.number().int().nonnegative().nullable(),
    environmentMaxReplicas: z.number().int().nonnegative().nullable(),
    environmentBoundsReason: z.string().nullable(),
    autoscalingMinReplicas: z.number().int().nonnegative().nullable(),
    /** The declared autoscaling policy's maxReplicas; null+`autoscalingReason` when no policy is declared. */
    autoscalingCeiling: z.number().int().nonnegative().nullable(),
    autoscalingReason: z.string().nullable(),
    /** The project quota's per-service replica cap; null when no quota is configured or none could be read. */
    quotaLimitReplicas: z.number().int().positive().nullable(),
    quotaAllowed: z.boolean(),
    quotaReason: z.string().nullable(),
    capacity: deploymentScaleCapacitySchema,
    scaleToZeroAllowed: z.boolean(),
    scaleToZeroSource: z.enum([
        'autoscaling-min-replicas-zero',
        'auto-sleep',
        'none',
    ]),
    scaleToZeroReason: z.string(),
    /** True only when the real scale path would accept this count today. */
    allowed: z.boolean(),
    /** The typed refusal the apply path throws, or null when allowed. */
    refusalCode: deploymentScaleRefusalCodeSchema.nullable(),
    refusalReason: z.string().nullable(),
})
export type DeploymentScalePreviewOutput = z.infer<
    typeof deploymentScalePreviewOutputSchema
>

export const deploymentScalePreviewInputSchema = z.object({
    replicas: z.number().int().min(0).max(100),
})
export type DeploymentScalePreviewInput = z.infer<
    typeof deploymentScalePreviewInputSchema
>

const deploymentScalePreviewOps = standard.zod(
    deploymentScalePreviewOutputSchema,
    'deploymentScalePreview'
)

/**
 * POST (like `scale` and `dryRun`) because the target count travels in the
 * body; the procedure itself is read-only — it writes no row and calls no
 * engine write.
 */
export const deploymentScalePreviewContract = deploymentScalePreviewOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('serviceId', z.uuid())}/scale-preview`)
            .body(deploymentScalePreviewInputSchema)
    )
    .output(deploymentScalePreviewOutputSchema)
    .errors((e) => [
        // 404 when the service is unknown; 403 without read access to it. A pure
        // read cannot refuse with a state conflict, so no 409 is declared.
        ...standardDomainErrorContracts(e, { without: ['conflict'] }),
    ])
    .build()
