import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * PROJ-030 — "Redeploy needed": the saved config/env versus the plan in force.
 *
 * The answer is a comparison of two hashes over the same canonical snapshot
 * (`hashDeployableConfig`): the current resolved config + environment, and the
 * one sealed on the latest successful deployment's release manifest. Env values
 * enter the hash as sha256 only, so this endpoint never returns a secret.
 *
 * `needed: null` is a real answer, not a missing one: a preview is resolved per
 * run, and a run without a sealed plan cannot be compared. The UI must render
 * neither a badge nor a green "up to date" in that case.
 */
export const redeployStatusChangeSchema = z.object({
    /** `config` is a leaf path of the effective config; `environment` is an env key. */
    kind: z.enum(['config', 'environment']),
    key: z.string().min(1),
})
export type RedeployStatusChange = z.infer<typeof redeployStatusChangeSchema>

export const redeployStatusSchema = z.object({
    serviceId: z.uuid(),
    environment: z.string().min(1),
    environmentId: z.uuid().nullable(),
    needed: z.boolean().nullable(),
    /** sha256 over the resolved config/env the service would deploy NOW. */
    currentHash: z.string().nullable(),
    /** sha256 over the config/env sealed on the deployment in force. */
    deployedHash: z.string().nullable(),
    changes: z.array(redeployStatusChangeSchema),
    /** True when more differences exist than `changes` reports. */
    truncated: z.boolean(),
    /** The successful deployment the comparison used; null when there is none. */
    deployedDeploymentId: z.uuid().nullable(),
    deployedAt: z.string().nullable(),
    /** Why `needed` is what it is — also the badge tooltip. */
    reason: z.string(),
})
export type RedeployStatus = z.infer<typeof redeployStatusSchema>

const redeployStatusOps = standard.zod(redeployStatusSchema, 'redeployStatus')

/**
 * GET /deployments/:serviceId/redeploy-status?environment=<id|slug|name>
 *
 * `environment` is the same free-form reference the trigger accepts, so the
 * screen can pass whichever the operator picked.
 */
export const deploymentRedeployStatusContract = redeployStatusOps
    .read()
    .input((b) =>
        b
            .params((p) => p`/${p('serviceId', z.uuid())}/redeploy-status`)
            .query(z.object({ environment: z.string().min(1) }))
    )
    .output(redeployStatusSchema)
    .errors((e) => [
        // 404 when the service or the environment does not exist in its project.
        ...standardDomainErrorContracts(e),
    ])
    .build()
