'use client'

import { activityOrpc } from './client'

/**
 * Flat aliases for every `activity.*` procedure the feed and the watch
 * controls call, flat by operation (the saved-views precedent): the feed
 * read (`GET /activity`), the caller's subscriptions (`GET /watches`), a
 * watch (`POST /watches`) and an unwatch by triple
 * (`POST /watches/unwatch`). The domain reads its own contract through
 * `./client`, so the aliases come from that client, not the shared `orpc`
 * utils.
 */
export const activityEndpoints = {
    list: activityOrpc.list,
    watchesList: activityOrpc.watches.list,
    watch: activityOrpc.watches.watch,
    unwatch: activityOrpc.watches.unwatch,
} as const

export type ActivityEndpoints = typeof activityEndpoints
