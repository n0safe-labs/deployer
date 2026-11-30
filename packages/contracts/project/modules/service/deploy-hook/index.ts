import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Per-service deploy hook (`DEPLOY-081`): a tokenised URL a CI job POSTs to.
 *
 * ── WHY THE TOKEN IS RETURNED ONLY BY CREATE/ROTATE ──────────────────────
 * The service stores a hash, so `status` can truthfully say "configured" and
 * name the token's prefix without ever being able to hand the token back. That
 * is the whole point of the design: a settings page cannot leak what the server
 * does not hold.
 */

export const serviceDeployHookStatusSchema = z.object({
    enabled: z.boolean(),
    /** Leading characters of the live token, for telling hooks apart. Never the token. */
    prefix: z.string().nullable(),
    rotatedAt: z.date().nullable(),
})

export type ServiceDeployHookStatus = z.infer<
    typeof serviceDeployHookStatusSchema
>

export const serviceCreateDeployHookOutputSchema =
    serviceDeployHookStatusSchema.extend({
        /** The raw token. Returned exactly once — creating again ROTATES it. */
        token: z.string().min(1),
    })

export type ServiceCreateDeployHookOutput = z.infer<
    typeof serviceCreateDeployHookOutputSchema
>

const createOps = standard.zod(
    serviceCreateDeployHookOutputSchema,
    'serviceCreateDeployHook'
)

/** Create a hook, or rotate the existing one. The old token stops working immediately. */
export const serviceCreateDeployHookContract = createOps
    .create()
    .summary('Create or rotate a service deploy hook')
    // Creating or rotating a hook takes no body. `.create()` defaults the body
    // to the output entity, so the explicit empty body is what keeps clients
    // from being asked for one.
    .input((b) =>
        b
            .params((p) => p`/${p('serviceId', z.uuid())}/deploy-hook`)
            .body(z.object({}))
    )
    .output(serviceCreateDeployHookOutputSchema)
    .errors((e) => [
        // 404 for unknown service; 403 when the caller may not administer it.
        ...standardDomainErrorContracts(e),
    ])
    .build()

const statusOps = standard.zod(
    serviceDeployHookStatusSchema,
    'serviceDeployHook'
)

/** Whether a hook is configured, without the secret. */
export const serviceDeployHookContract = statusOps
    .read()
    .summary('Read a service deploy hook (never returns the token)')
    .input((b) => b.params((p) => p`/${p('serviceId', z.uuid())}/deploy-hook`))
    .output(serviceDeployHookStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const revokeOps = standard.zod(
    serviceDeployHookStatusSchema,
    'serviceRevokeDeployHook'
)

/** Revoke the hook: the stored hash is cleared, so every token for it stops working. */
export const serviceRevokeDeployHookContract = revokeOps
    .delete()
    .summary('Revoke a service deploy hook')
    .input((b) => b.params((p) => p`/${p('serviceId', z.uuid())}/deploy-hook`))
    .output(serviceDeployHookStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * One path, three methods — like the network sub-router. `status` is the read a
 * settings screen makes; `create` also rotates; `revoke` clears the hash.
 */
export const serviceDeployHookRouter = oc
    .meta(openapi({ tags: ['Service Deploy Hook'] }))
    .router({
        status: serviceDeployHookContract,
        create: serviceCreateDeployHookContract,
        revoke: serviceRevokeDeployHookContract,
    })
