'use client'

import { savedViewsOrpc } from './client'

/**
 * Flat aliases for every `savedViews.*` procedure the dashboard calls,
 * flat by operation (the notifications precedent): the saved-view CRUD
 * (`/saved-views`, `/saved-views/{id}`), the recents (`/recent-resources`)
 * and the favourites (`/favourite-resources`, `/favourite-resources/{id}`).
 * The domain reads its own contract through `./client`, so the aliases
 * come from that client, not the shared `orpc` utils.
 */
export const savedViewsEndpoints = {
    list: savedViewsOrpc.list,
    create: savedViewsOrpc.create,
    update: savedViewsOrpc.update,
    remove: savedViewsOrpc.remove,
    listRecents: savedViewsOrpc.recentList,
    recordRecent: savedViewsOrpc.recordRecent,
    listFavourites: savedViewsOrpc.favouriteList,
    createFavourite: savedViewsOrpc.favouriteCreate,
    removeFavourite: savedViewsOrpc.favouriteRemove,
    toggleFavourite: savedViewsOrpc.favouriteToggle,
} as const

export type SavedViewsEndpoints = typeof savedViewsEndpoints
