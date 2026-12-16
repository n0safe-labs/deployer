import z from 'zod/v4'

import { standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'
import { runtimeServiceNameSchema, runtimeServiceSchema } from './service'

export const runtimeDiscoveryWaitQuerySchema = z.object({
    timeoutMs: z.coerce.number().int().min(1).max(30_000).optional(),
    pollIntervalMs: z.coerce.number().int().min(50).max(5_000).optional(),
})

export type RuntimeDiscoveryWaitQuery = z.infer<
    typeof runtimeDiscoveryWaitQuerySchema
>

/**
 * Wait for one service to become resolvable, bounded by the caller's timeout.
 *
 * Returns the same service row as `discovery.resolve`; the runtime answers
 * `DEADLINE_EXCEEDED` when the service does not appear in time.
 */
export const runtimeDiscoveryWaitContract = standard
    .zod(runtimeServiceSchema, 'runtimeService')
    .read()
    .path('/v1/discovery/services/{name}/wait')
    .input((b) =>
        b
            .params(z.object({ name: runtimeServiceNameSchema }))
            .query(runtimeDiscoveryWaitQuerySchema)
    )
    .output(runtimeServiceSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
