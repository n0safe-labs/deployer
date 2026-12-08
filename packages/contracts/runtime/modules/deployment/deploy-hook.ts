import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    standardDomainErrorPayloadSchema,
} from '@deployer/orpc-utils'

import { deploymentTriggerOutputSchema } from './crud'

/**
 * The deploy-hook entry point (`DEPLOY-081`): `POST /deployments/hooks/:serviceId`.
 *
 * ── WHY THIS IS PUBLIC, AND WHAT PROTECTS IT ──────────────────────────────
 * A CI provider has no session, so the token IS the credential. It is sent as
 * `?token=` (what `curl` makes easy) or `X-Deploy-Hook-Token`, verified against
 * the stored SHA-256 in constant time, and the endpoint is rate-limited per
 * service. Everything after verification goes through the same trigger registry
 * and the same deployment service the dashboard uses.
 *
 * `tag` is recorded with the deployment (`source.customData.tag`) so a deploy
 * started by CI can be traced back to the commit that asked for it.
 */
export const deploymentDeployHookInputSchema = z.object({
    /** The raw hook token. Also accepted in `X-Deploy-Hook-Token` (keeps it out of access logs). */
    token: z.string().min(1).optional(),
    /** Optional caller label (a commit SHA, a CI run URL), stored with the deployment. */
    tag: z.string().min(1).max(256).optional(),
    /**
     * The environment the CI job deploys to. Required by the runtime when the
     * hook fires: a hook must name its target, never inherit `production`.
     */
    environment: z.string().trim().min(1).max(128).optional(),
})
export type DeploymentDeployHookInput = z.infer<
    typeof deploymentDeployHookInputSchema
>

const deployHookOps = standard.zod(
    deploymentTriggerOutputSchema,
    'deploymentDeployHook'
)

export const deploymentDeployHookContract = deployHookOps
    .create()
    .summary('Deploy a service through its deploy hook token')
    .input((b) =>
        b
            .params((p) => p`/hooks/${p('serviceId', z.uuid())}`)
            .query(deploymentDeployHookInputSchema)
    )
    .output(deploymentTriggerOutputSchema)
    .errors((e) => [
        // 404 unknown service, 403 a missing/wrong/revoked token, 429 rate limited.
        ...standardDomainErrorContracts(e),
        e('TOO_MANY_REQUESTS')
            .message('Too many deploy hook calls')
            .status(429)
            .data(standardDomainErrorPayloadSchema),
    ])
    .build()
