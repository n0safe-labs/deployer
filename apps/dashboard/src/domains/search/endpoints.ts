'use client'

import { searchOrpc } from './client'

/**
 * Flat aliases for every `search.*` procedure the palette calls: the one
 * permission-aware global search (`GET /search?q=&limitPerKind=`). The
 * domain reads its own contract through `./client` (the billing
 * precedent), so the aliases come from that client, not the shared
 * `orpc` utils.
 */
export const searchEndpoints = {
    search: searchOrpc.get,
} as const

export type SearchEndpoints = typeof searchEndpoints
