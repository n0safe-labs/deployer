import {
    savedViewAllowedFilterKeys,
    savedViewScreens,
    type FavouriteResource,
    type RecentResource,
    type SavedView,
    type SavedViewFilters,
    type SavedViewScope,
    type SavedViewScreen,
} from '@deployer/bff-contracts/modules/saved-views'

/**
 * The pure saved-view / shortcut rules the service and its spec share.
 *
 * ── WHY STALENESS IS A PURE FUNCTION OF (SCREEN, FILTERS) ───────────────────
 * A stored view outlives the screen it names: a parameter is renamed or
 * dropped and the row still sits in the table. `staleFor` is the one place
 * that decides what that means — unknown screen, or any filter key outside
 * the screen's allowed set — so the list, the create answer and the spec all
 * report the same `stale`/`staleKeys` pair. Keys are never dropped from the
 * stored filters: an offending key is listed in `staleKeys`, not removed, so
 * the screen can show the operator exactly what no longer applies.
 *
 * ── WHY THE UPSERT AND COLLISION KEYS ARE STRINGS ───────────────────────────
 * The table carries three partial unique indexes (user scope by owner, project
 * scope by project, organization scope by organization). `savedViewUpsertKey`
 * renders the uniqueness scope as one comparable string, which is what the
 * in-memory spec fake keys on and what `savedViewNameCollision` scans for: the
 * decision "same name, same scope, same screen" is made once, here, instead of
 * in SQL flavours.
 */

/** The stored saved-view row as the repository returns it. Timestamps are ISO. */
export type SavedViewRecord = {
    readonly id: string
    readonly ownerId: string
    readonly projectId: string | null
    readonly organizationId: string | null
    readonly scope: SavedViewScope
    readonly screen: string
    readonly name: string
    readonly filters: SavedViewFilters
    readonly createdAt: string
    readonly updatedAt: string
}

/** The stored recent row as the repository returns it. */
export type RecentResourceRecord = {
    readonly id: string
    readonly userId: string
    readonly kind: string
    readonly resourceId: string
    readonly name: string
    readonly path: string
    readonly lastOpenedAt: string
    readonly openCount: number
}

/** The stored favourite row as the repository returns it. */
export type FavouriteResourceRecord = {
    readonly id: string
    readonly userId: string
    readonly kind: string
    readonly resourceId: string
    readonly name: string
    readonly path: string
    readonly createdAt: string
}

/** Bounds mirrored by the contract schemas and the table CHECKs. */
export const SAVED_VIEW_NAME_MAX = 120
export const RECENT_RESOURCE_KEEP = 50
export const RECENT_LIST_DEFAULT = 10
export const RESOURCE_KIND_MAX = 64
export const RESOURCE_ID_MAX = 200
export const RESOURCE_NAME_MAX = 200
export const RESOURCE_PATH_MAX = 500

/**
 * Whether a screen name is one of the registry's screens. A stored row is
 * not bound by the contract enum, so this is a runtime check, not a cast.
 */
export function isSavedViewScreen(screen: string): screen is SavedViewScreen {
    return (savedViewScreens as readonly string[]).includes(screen)
}

/**
 * The staleness of one stored (screen, filters) pair.
 *
 * An unknown screen makes every stored key offending — there is no allowed
 * set to be inside — so `staleKeys` lists them all rather than pretending
 * the view is clean. A known screen lists exactly the keys it does not read.
 */
export function staleFor(
    screen: string,
    filters: SavedViewFilters
): { readonly stale: boolean; readonly staleKeys: string[] } {
    const keys = Object.keys(filters).sort()
    if (!isSavedViewScreen(screen)) {
        return { stale: true, staleKeys: keys }
    }
    const allowed = new Set(savedViewAllowedFilterKeys[screen])
    const staleKeys = keys.filter((key) => !allowed.has(key))
    return { stale: staleKeys.length > 0, staleKeys }
}

/** The contract view of one stored row, with its computed staleness. */
export function toSavedView(record: SavedViewRecord): SavedView {
    const { stale, staleKeys } = staleFor(record.screen, record.filters)
    return {
        id: record.id,
        name: record.name,
        scope: record.scope,
        screen: record.screen,
        projectId: record.projectId,
        organizationId: record.organizationId,
        filters: record.filters,
        stale,
        staleKeys,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
    }
}

/** The contract view of one stored recent. */
export function toRecentResource(record: RecentResourceRecord): RecentResource {
    return {
        id: record.id,
        kind: record.kind,
        resourceId: record.resourceId,
        name: record.name,
        path: record.path,
        lastOpenedAt: record.lastOpenedAt,
        openCount: record.openCount,
    }
}

/** The contract view of one stored favourite. */
export function toFavouriteResource(
    record: FavouriteResourceRecord
): FavouriteResource {
    return {
        id: record.id,
        kind: record.kind,
        resourceId: record.resourceId,
        name: record.name,
        path: record.path,
        createdAt: record.createdAt,
    }
}

/**
 * The trimmed view name, or `null` when it is empty or over the bound. The
 * contract schema already enforces this at the HTTP boundary; the service
 * re-checks because the uniqueness key compares the stored name exactly —
 * an untrimmed duplicate must never reach the table.
 */
export function normalizeSavedViewName(name: string): string | null {
    const trimmed = name.trim()
    if (trimmed === '' || trimmed.length > SAVED_VIEW_NAME_MAX) return null
    return trimmed
}

/**
 * The uniqueness scope of a view as one comparable key: the user who owns a
 * user view, or the project that owns a project view, plus screen and name.
 * Two writes with the same key are the same view (the POST upserts); two
 * writes whose keys differ by scope owner never collide.
 */
export function savedViewUpsertKey(input: {
    readonly scope: SavedViewScope
    readonly ownerId: string
    readonly projectId: string | null
    readonly organizationId?: string | null
    readonly screen: string
    readonly name: string
}): string {
    const owner =
        input.scope === 'project'
            ? `project:${input.projectId ?? ''}`
            : input.scope === 'organization'
              ? `organization:${input.organizationId ?? ''}`
              : `user:${input.ownerId}`
    return `${owner}|${input.screen}|${input.name}`
}

/**
 * The row a rename would collide with, if any: another row (different id)
 * in the same uniqueness scope carrying the target name. Rows are the
 * caller's already-scoped siblings; the key comparison is the decision.
 */
export function savedViewNameCollision(
    rows: readonly SavedViewRecord[],
    target: {
        readonly scope: SavedViewScope
        readonly ownerId: string
        readonly projectId: string | null
        readonly organizationId?: string | null
        readonly screen: string
        readonly name: string
        readonly excludeId: string
    }
): SavedViewRecord | null {
    const key = savedViewUpsertKey(target)
    for (const row of rows) {
        if (row.id === target.excludeId) continue
        if (savedViewUpsertKey(row) === key) return row
    }
    return null
}

/**
 * The recent-list page size: the caller's ask clamped to the contract's
 * bounds (default 10, at most 50). A non-finite or sub-1 ask is the default,
 * never zero rows presented as "no recents".
 */
export function clampRecentLimit(limit: number | undefined): number {
    if (limit === undefined || !Number.isFinite(limit)) {
        return RECENT_LIST_DEFAULT
    }
    const whole = Math.floor(limit)
    if (whole < 1) return RECENT_LIST_DEFAULT
    return Math.min(whole, RECENT_RESOURCE_KEEP)
}

/**
 * The ids a prune deletes: everything beyond the newest `keep` rows in a
 * newest-first list. The repository applies the same bound in SQL inside
 * the upsert transaction; this pure form is the bound the spec asserts.
 */
export function recentIdsBeyondKeep(
    newestFirst: readonly { readonly id: string }[],
    keep: number = RECENT_RESOURCE_KEEP
): string[] {
    return newestFirst.slice(keep).map((row) => row.id)
}

/** A validated shortcut write: every field trimmed and within its bound. */
export type ResourceShortcutInput = {
    readonly kind: string
    readonly resourceId: string
    readonly name: string
    readonly path: string
}

/**
 * The normalized shortcut write, or the reason it was refused. The contract
 * schemas enforce the same bounds at the boundary; the service re-checks so
 * a direct caller cannot store an unbounded kind or path.
 */
export function normalizeResourceShortcut(input: {
    readonly kind: string
    readonly resourceId: string
    readonly name: string
    readonly path: string
}):
    | { readonly ok: true; readonly value: ResourceShortcutInput }
    | { readonly ok: false; readonly reason: string } {
    const kind = input.kind.trim()
    const resourceId = input.resourceId.trim()
    const name = input.name.trim()
    const path = input.path.trim()
    if (kind === '' || kind.length > RESOURCE_KIND_MAX)
        return { ok: false, reason: 'A resource kind needs 1–64 characters.' }
    if (resourceId === '' || resourceId.length > RESOURCE_ID_MAX)
        return {
            ok: false,
            reason: 'A resource id needs 1–200 characters.',
        }
    if (name === '' || name.length > RESOURCE_NAME_MAX)
        return { ok: false, reason: 'A resource name needs 1–200 characters.' }
    if (path === '' || path.length > RESOURCE_PATH_MAX)
        return { ok: false, reason: 'A resource path needs 1–500 characters.' }
    return { ok: true, value: { kind, resourceId, name, path } }
}
