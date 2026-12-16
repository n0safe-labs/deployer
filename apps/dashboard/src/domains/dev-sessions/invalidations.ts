'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { devSessionsEndpoints } from './endpoints'

/**
 * Every dev-session write refreshes the one read the panel renders:
 * `current` (session + capability, never a token). `start` therefore never
 * puts its token into query data — the result goes only to the caller's
 * component state (see `reveal.ts`), and the invalidated `current` payload
 * has no token field. No polling: the panel re-reads only here, on mutation.
 */
export const devSessionsInvalidations = defineInvalidations(
    devSessionsEndpoints,
    {
        start: ({ keys }) => [keys.current()],
        stop: ({ keys }) => [keys.current()],
        heartbeat: ({ keys }) => [keys.current(), keys.history()],
        setCapability: ({ keys }) => [keys.current()],
    }
)
