import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Preview sleep/wake — the lifecycle a long-running preview needs when it is
 * scaled to zero. Kept out of `deploymentContract` (which already sits at the
 * declaration serialization limit) and out of the BFF's public surface: the BFF
 * composes these as its own small procedures.
 */

export const deploymentPreviewSleepResultSchema = z.object({
    deploymentId: z.uuid(),
    sleeping: z.boolean(),
    /** Containers actually stopped and removed. */
    stopped: z.number().int().nonnegative(),
})
export type DeploymentPreviewSleepResult = z.infer<
    typeof deploymentPreviewSleepResultSchema
>

export const deploymentPreviewWakeResultSchema = z.object({
    /** The NEW deployment that replays the sleeping image. */
    deploymentId: z.uuid(),
    status: z.string(),
    message: z.string(),
})
export type DeploymentPreviewWakeResult = z.infer<
    typeof deploymentPreviewWakeResultSchema
>

const sleepOps = standard.zod(
    deploymentPreviewSleepResultSchema,
    'deploymentPreviewSleep'
)

export const deploymentPreviewSleepContract = sleepOps
    .create()
    .path('/deployments/{id}/preview/sleep')
    .input((b) =>
        b
            .params((p) => p`/deployments/${p('id', z.uuid())}/preview/sleep`)
            .body(z.object({}).optional())
    )
    .output(deploymentPreviewSleepResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const wakeOps = standard.zod(
    deploymentPreviewWakeResultSchema,
    'deploymentPreviewWake'
)

export const deploymentPreviewWakeContract = wakeOps
    .create()
    .path('/deployments/{id}/preview/wake')
    .input((b) =>
        b
            .params((p) => p`/deployments/${p('id', z.uuid())}/preview/wake`)
            .body(z.object({}).optional())
    )
    .output(deploymentPreviewWakeResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
