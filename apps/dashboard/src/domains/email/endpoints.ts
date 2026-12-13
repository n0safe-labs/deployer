'use client'

import { orpc } from '@/lib/orpc'

/** The email oRPC procedures, flat by operation. */
export const emailEndpoints = {
    status: orpc.email.status,
    update: orpc.email.update,
    test: orpc.email.test,
} as const

export type EmailEndpoints = typeof emailEndpoints
