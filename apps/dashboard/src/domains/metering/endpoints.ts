'use client'

import { orpc } from '@/lib/orpc'

/** The metering domain's oRPC endpoints, flat-aliased. */
export const meteringEndpoints = {
    get: orpc.metering.get,
    quotaUpdate: orpc.metering.quotaUpdate,
} as const

export type MeteringEndpoints = typeof meteringEndpoints
