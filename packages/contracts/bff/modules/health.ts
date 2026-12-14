import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The PUBLIC platform status — liveness plus build identity, and nothing else.
 *
 * An uptime probe has no session, so this answer carries only what such a
 * caller may see: the rolled-up `status`, the `version`, the build `commit`
 * (null when the build did not stamp one) and when it was `checkedAt`.
 * Services, ingress, engine, mode and artifacts stay on the authenticated
 * `platform.health` roll-up (`platform-health.ts`).
 */
export const platformStatusSchema = z.object({
    status: z.enum(['healthy', 'degraded', 'unreachable']),
    version: z.string(),
    commit: z.string().nullable(),
    checkedAt: z.string(),
})
export type PlatformStatus = z.output<typeof platformStatusSchema>

const platformStatusOps = standard.zod(platformStatusSchema, 'platformStatus')

/** Public by design: see the module comment. Exactly one access middleware,
 * `publicAccess()` + `accessPublic(...)`, in its controller. */
export const platformStatusContract = platformStatusOps
    .list()
    .path('/health/status')
    .input(z.object({}).optional())
    .output(platformStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The public health namespace, for the primary's barrel wiring:
 * `bffContract.health.status`. The route is `/health/status` either way; the
 * namespace only makes it typed on the dashboard/SDK client.
 */
export const bffHealthContract = oc.router({ status: platformStatusContract })
