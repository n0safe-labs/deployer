import type {
    FavouriteResource,
    RecentResource,
    SavedView,
    SavedViewFilters,
} from '@deployer/bff-contracts/modules/saved-views'

export type {
    CreateSavedViewRequest,
    FavouriteResource,
    FavouriteResourceRequest,
    RecentResource,
    RecordRecentResourceRequest,
    SavedView,
    SavedViewFilters,
    SavedViewScope,
    SavedViewScreen,
    UpdateSavedViewRequest,
} from '@deployer/bff-contracts/modules/saved-views'

/**
 * Why a stale view cannot be applied, in one clause: the keys the
 * server no longer recognises for that screen, named as stored. The
 * server computes `stale`/`staleKeys` at read time; the client only
 * words them, it never re-derives staleness from the filter map.
 */
export function staleReason(view: Pick<SavedView, 'staleKeys'>): string {
    return view.staleKeys.length > 0
        ? `No longer understood: ${view.staleKeys.join(', ')}`
        : 'Some saved filters are no longer understood'
}

/** Whether this exact resource (kind + id) is already a favourite. */
export function isFavourite(
    favourites: readonly FavouriteResource[],
    kind: string,
    resourceId: string
): boolean {
    return favourites.some(
        (entry) => entry.kind === kind && entry.resourceId === resourceId
    )
}

/**
 * The favourite row for a resource, when one exists: the delete path
 * keys on the favourite's own id, not on the resource it points at.
 */
export function favouriteFor(
    favourites: readonly FavouriteResource[],
    kind: string,
    resourceId: string
): FavouriteResource | undefined {
    return favourites.find(
        (entry) => entry.kind === kind && entry.resourceId === resourceId
    )
}

export type RecentLike = Pick<
    RecentResource,
    'kind' | 'resourceId' | 'name' | 'path'
>
export type FavouriteLike = Pick<
    FavouriteResource,
    'kind' | 'resourceId' | 'name' | 'path'
>

/** The request bodies a palette/Board selection records, from either row shape. */
export function recentRequestOf(row: RecentLike) {
    return {
        kind: row.kind,
        resourceId: row.resourceId,
        name: row.name,
        path: row.path,
    } as const
}

export function favouriteRequestOf(row: FavouriteLike) {
    return {
        kind: row.kind,
        resourceId: row.resourceId,
        name: row.name,
        path: row.path,
    } as const
}

/**
 * Serialise one screen's current URL filter set for storage: only the
 * screen's allowed keys, verbatim, defaults included as stored. The
 * caller builds the map from its own typed URL state (each screen owns
 * its key list); this keeps "what was on screen" from gaining or
 * losing keys on the way to the server.
 */
export function serialiseFilters(
    allowedKeys: readonly string[],
    values: Readonly<Record<string, unknown>>
): SavedViewFilters {
    const filters: SavedViewFilters = {}
    for (const key of allowedKeys) {
        const value = values[key]
        if (
            typeof value === 'string' ||
            typeof value === 'number' ||
            typeof value === 'boolean' ||
            value === null ||
            Array.isArray(value)
        ) {
            filters[key] = value as SavedViewFilters[string]
        }
    }
    return filters
}
