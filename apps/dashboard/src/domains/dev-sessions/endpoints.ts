'use client'

import { orpc } from '@/lib/orpc'

/**
 * The dev-sessions domain's BFF procedures, one leaf per operation.
 *
 * `devSessionsBffContract` is registered as `devSessions` in the
 * `bffContract` barrel, so these are the oRPC TanStack utils: `call`, `key`,
 * `queryOptions` and `mutationOptions` come from the contract itself. The
 * read composes as `{ query }` and every write as `{ body }`, the same shape
 * every other BFF module uses. `heartbeat` carries its token only as the
 * presented-once call input — never cached, persisted or logged here.
 */
export const devSessionsEndpoints = {
    current: orpc.devSessions.current,
    history: orpc.devSessions.history,
    start: orpc.devSessions.start,
    stop: orpc.devSessions.stop,
    heartbeat: orpc.devSessions.heartbeat,
    setCapability: orpc.devSessions.setCapability,
} as const
