'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat aliases for every `chatops.*` procedure the ChatOps surfaces call,
 * named by the operation each hook uses.
 */
export const chatopsEndpoints = {
    connectionsList: orpc.chatops.connectionsList,
    invocationsList: orpc.chatops.invocationsList,
    connectionCreate: orpc.chatops.connectionCreate,
    connectionUpdate: orpc.chatops.connectionUpdate,
    connectionDisable: orpc.chatops.connectionDisable,
} as const

export type ChatopsEndpoints = typeof chatopsEndpoints
