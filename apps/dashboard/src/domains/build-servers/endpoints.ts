'use client'

import { orpc } from '@/lib/orpc'

/** The build-servers oRPC procedures, flat by operation. */
export const buildServersEndpoints = {
    get: orpc.buildServers.get,
    status: orpc.buildServers.status,
    update: orpc.buildServers.update,
    test: orpc.buildServers.test,
} as const

export type BuildServersEndpoints = typeof buildServersEndpoints
