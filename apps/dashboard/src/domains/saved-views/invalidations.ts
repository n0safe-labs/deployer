'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { savedViewsEndpoints } from './endpoints'

/**
 * Every write refreshes the reads it can move: a saved-view write
 * refreshes the saved-view list, a recorded recent refreshes the recents
 * (and therefore the Board section and the palette's empty state), a
 * favourite write refreshes the favourites everywhere they render.
 * Keys come from the flat endpoint leaves, so a list read by screen or
 * project is refreshed by its own leaf key.
 */
export const savedViewsInvalidations = defineInvalidations(
    savedViewsEndpoints,
    {
        create: ({ keys }) => [keys.list()],
        update: ({ keys }) => [keys.list()],
        remove: ({ keys }) => [keys.list()],
        recordRecent: ({ keys }) => [keys.listRecents()],
        createFavourite: ({ keys }) => [keys.listFavourites()],
        removeFavourite: ({ keys }) => [keys.listFavourites()],
        toggleFavourite: ({ keys }) => [keys.listFavourites()],
    }
)
