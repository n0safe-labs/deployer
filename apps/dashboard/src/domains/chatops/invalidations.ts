'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { chatopsEndpoints } from './endpoints'

/**
 * The full original `invalidate:` set per write, preserved exactly.
 * Each entry lists the read leaf keys via `keys.<op>()` plus the verbatim
 * scope key the old lists named (`orpc.chatops.key()`), so the namespace
 * breadth is kept, not narrowed to a single leaf. Every mutation
 * originally invalidated that one `SCOPE`, so every entry lists it.
 */
export const chatopsInvalidations = defineInvalidations(chatopsEndpoints, {
    connectionCreate: ({ keys }) => [
        keys.connectionsList(),
        keys.invocationsList(),
        orpc.chatops.key(),
    ],
    connectionUpdate: ({ keys }) => [
        keys.connectionsList(),
        keys.invocationsList(),
        orpc.chatops.key(),
    ],
    connectionDisable: ({ keys }) => [
        keys.connectionsList(),
        keys.invocationsList(),
        orpc.chatops.key(),
    ],
})
