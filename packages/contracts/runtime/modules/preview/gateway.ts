import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The PUBLIC preview gateway. It is the only unauthenticated surface of the
 * runtime: a browser hitting a sleeping preview needs to learn that it is
 * asleep and ask for the wake, without a console session.
 *
 * `wakeToken` is an HMAC of the deployment id minted by this process. It cannot
 * start an arbitrary deployment: the token is only issued by `state` when that
 * deployment is actually asleep.
 */

export const previewGatewayStateSchema = z.enum([
    'sleeping',
    'starting',
    'awake',
    'unknown',
])
export type PreviewGatewayState = z.infer<typeof previewGatewayStateSchema>

export const previewGatewayStateOutputSchema = z.object({
    state: previewGatewayStateSchema,
    deploymentId: z.string().nullable(),
    serviceId: z.string().nullable(),
    serviceName: z.string().nullable(),
    host: z.string(),
    /** Present only while sleeping; the wake endpoint verifies it. */
    wakeToken: z.string().nullable(),
})
export type PreviewGatewayStateOutput = z.infer<
    typeof previewGatewayStateOutputSchema
>

export const previewGatewayStateInputSchema = z.object({
    host: z.string().min(1).max(255),
})

const stateOps = standard.zod(
    previewGatewayStateOutputSchema,
    'previewGatewayState'
)
export const previewGatewayStateContract = stateOps
    // `.read()` pre-declares a `{id}` path param, which would make this public
    // route require a params object it does not have; `.list()` keeps the input
    // exactly the query part the handler reads.
    .list()
    .path('/preview/state')
    .input((b) => b.query(previewGatewayStateInputSchema))
    .output(previewGatewayStateOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const previewGatewayWakeInputSchema = z.object({
    deploymentId: z.uuid(),
    token: z.string().min(1),
})

export const previewGatewayWakeOutputSchema = z.object({
    accepted: z.boolean(),
    deploymentId: z.string().nullable(),
    status: z.string().nullable(),
    message: z.string(),
})
export type PreviewGatewayWakeOutput = z.infer<
    typeof previewGatewayWakeOutputSchema
>

const wakeOps = standard.zod(
    previewGatewayWakeOutputSchema,
    'previewGatewayWake'
)
export const previewGatewayWakeContract = wakeOps
    .create()
    .path('/preview/wake')
    .input((b) => b.body(previewGatewayWakeInputSchema))
    .output(previewGatewayWakeOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
