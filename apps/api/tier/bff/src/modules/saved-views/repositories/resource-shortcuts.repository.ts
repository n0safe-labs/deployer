import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    favouriteResources,
    recentResources,
    type FavouriteResourceRow,
    type RecentResourceRow,
} from '@deployer/schema/global/platform/recent-resource'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import {
    RECENT_RESOURCE_KEEP,
    type FavouriteResourceRecord,
    type RecentResourceRecord,
    type ResourceShortcutInput,
} from '../saved-views.model'

/**
 * The recent/favourite shortcut store: the caller's own rows, keyed by
 * `(user_id, kind, resource_id)`.
 *
 * ── WHY THE PRUNE RIDES THE UPSERT TRANSACTION ──────────────────────────────
 * "Record an open" and "keep at most 50 per user" are one fact: a write that
 * bumps a row past the bound and then crashes before pruning would leave a
 * 51-row history the next open silently fixes — but a crash-loop of opens
 * would grow it unboundedly in between. The upsert, the count bump and the
 * prune therefore commit or fail together (`db.transaction`), and the prune
 * deletes by the ids beyond the newest `keep` in the same
 * `(last_opened_at DESC, id DESC)` order the list reads.
 *
 * ── WHY THE TOGGLE IS INSERT-OR-DELETE, NEVER READ-THEN-WRITE ──────────────
 * `toggleFavourite` first attempts the insert with `DO NOTHING`: the row
 * coming back means "now pinned"; no row means the pin already existed, so
 * the delete by key that follows is the unpin. Two concurrent toggles
 * cannot both insert (the unique index serializes them) and the loser
 * deletes the winner's row, answering `favourited: false` — the state the
 * pair of toggles actually produced.
 *
 * ── WHY FAVOURITE UPSERTS KEEP THE ORIGINAL `created_at` ───────────────────
 * Re-favouriting is idempotent: the second POST returns the existing pin.
 * Refreshing the name/path snapshot is honest (the resource may have been
 * renamed); rewriting `created_at` would silently re-date the pin.
 */

const toRecent = (row: RecentResourceRow): RecentResourceRecord => ({
    id: row.id,
    userId: row.userId,
    kind: row.kind,
    resourceId: row.resourceId,
    name: row.name,
    path: row.path,
    lastOpenedAt: row.lastOpenedAt.toISOString(),
    openCount: row.openCount,
})

const toFavourite = (row: FavouriteResourceRow): FavouriteResourceRecord => ({
    id: row.id,
    userId: row.userId,
    kind: row.kind,
    resourceId: row.resourceId,
    name: row.name,
    path: row.path,
    createdAt: row.createdAt.toISOString(),
})

export type FavouriteToggleOutcome = {
    readonly favourited: boolean
    readonly favourite: FavouriteResourceRecord | null
}

export type ResourceShortcutsRepositoryShape = {
    /** The caller's recents, newest first, at most `limit` rows. */
    readonly listRecents: (
        userId: string,
        limit: number
    ) => Effect.Effect<
        readonly RecentResourceRecord[],
        StorageFailure,
        DatabasePort
    >
    /**
     * Record one open (upsert + count bump + snapshot refresh) and prune to
     * the newest `keep` rows for the user, in one transaction.
     */
    readonly upsertRecent: (
        userId: string,
        input: ResourceShortcutInput,
        keep?: number
    ) => Effect.Effect<RecentResourceRecord, StorageFailure, DatabasePort>
    /** Delete one of the caller's own recents; `false` when it is not theirs. */
    readonly deleteOwnRecent: (
        userId: string,
        id: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    /** The caller's favourites, most recently pinned first. */
    readonly listFavourites: (
        userId: string
    ) => Effect.Effect<
        readonly FavouriteResourceRecord[],
        StorageFailure,
        DatabasePort
    >
    /** Pin a resource; re-pinning refreshes the snapshot, keeps the pin. */
    readonly upsertFavourite: (
        userId: string,
        input: ResourceShortcutInput
    ) => Effect.Effect<FavouriteResourceRecord, StorageFailure, DatabasePort>
    /** Delete one of the caller's own favourites. */
    readonly deleteOwnFavourite: (
        userId: string,
        id: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    /** Pin when absent, unpin when present. */
    readonly toggleFavourite: (
        userId: string,
        input: ResourceShortcutInput
    ) => Effect.Effect<FavouriteToggleOutcome, StorageFailure, DatabasePort>
}

export class ResourceShortcutsRepository extends Context.Service<
    ResourceShortcutsRepository,
    ResourceShortcutsRepositoryShape
>()('bff/ResourceShortcutsRepository') {
    static readonly live = class ResourceShortcutsRepositoryImpl implements ResourceShortcutsRepositoryShape {
        listRecents(
            userId: string,
            limit: number
        ): ReturnType<ResourceShortcutsRepositoryShape['listRecents']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(recentResources)
                        .where(eq(recentResources.userId, userId))
                        .orderBy(
                            desc(recentResources.lastOpenedAt),
                            desc(recentResources.id)
                        )
                        .limit(limit)
                    return rows.map(toRecent)
                })
            })
        }

        upsertRecent(
            userId: string,
            input: ResourceShortcutInput,
            keep: number = RECENT_RESOURCE_KEEP
        ): ReturnType<ResourceShortcutsRepositoryShape['upsertRecent']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                return yield* storage(database, async (db) =>
                    db.transaction(async (tx) => {
                        const [row] = await tx
                            .insert(recentResources)
                            .values({
                                userId,
                                kind: input.kind,
                                resourceId: input.resourceId,
                                name: input.name,
                                path: input.path,
                                lastOpenedAt: now,
                                openCount: 1,
                            })
                            .onConflictDoUpdate({
                                target: [
                                    recentResources.userId,
                                    recentResources.kind,
                                    recentResources.resourceId,
                                ],
                                set: {
                                    name: input.name,
                                    path: input.path,
                                    lastOpenedAt: now,
                                    openCount: sql`${recentResources.openCount} + 1`,
                                },
                            })
                            .returning()
                        if (row === undefined) {
                            throw new Error(
                                'recent resource upsert returned no row'
                            )
                        }
                        const record = toRecent(row)
                        // The prune bound: ids beyond the newest `keep`
                        // in list order (saved-views.model's
                        // `recentIdsBeyondKeep` is this same cut).
                        const beyond = await tx
                            .select({ id: recentResources.id })
                            .from(recentResources)
                            .where(eq(recentResources.userId, userId))
                            .orderBy(
                                desc(recentResources.lastOpenedAt),
                                desc(recentResources.id)
                            )
                            .offset(keep)
                        if (beyond.length > 0) {
                            await tx.delete(recentResources).where(
                                inArray(
                                    recentResources.id,
                                    beyond.map((entry) => entry.id)
                                )
                            )
                        }
                        return record
                    })
                )
            })
        }

        deleteOwnRecent(
            userId: string,
            id: string
        ): ReturnType<ResourceShortcutsRepositoryShape['deleteOwnRecent']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const deleted = await db
                        .delete(recentResources)
                        .where(
                            and(
                                eq(recentResources.id, id),
                                eq(recentResources.userId, userId)
                            )
                        )
                        .returning({ id: recentResources.id })
                    return deleted.length > 0
                })
            })
        }

        listFavourites(
            userId: string
        ): ReturnType<ResourceShortcutsRepositoryShape['listFavourites']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(favouriteResources)
                        .where(eq(favouriteResources.userId, userId))
                        .orderBy(
                            desc(favouriteResources.createdAt),
                            desc(favouriteResources.id)
                        )
                    return rows.map(toFavourite)
                })
            })
        }

        upsertFavourite(
            userId: string,
            input: ResourceShortcutInput
        ): ReturnType<ResourceShortcutsRepositoryShape['upsertFavourite']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .insert(favouriteResources)
                        .values({
                            userId,
                            kind: input.kind,
                            resourceId: input.resourceId,
                            name: input.name,
                            path: input.path,
                        })
                        .onConflictDoUpdate({
                            target: [
                                favouriteResources.userId,
                                favouriteResources.kind,
                                favouriteResources.resourceId,
                            ],
                            set: { name: input.name, path: input.path },
                        })
                        .returning()
                    if (row === undefined) {
                        throw new Error(
                            'favourite resource upsert returned no row'
                        )
                    }
                    return toFavourite(row)
                })
            })
        }

        deleteOwnFavourite(
            userId: string,
            id: string
        ): ReturnType<ResourceShortcutsRepositoryShape['deleteOwnFavourite']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const deleted = await db
                        .delete(favouriteResources)
                        .where(
                            and(
                                eq(favouriteResources.id, id),
                                eq(favouriteResources.userId, userId)
                            )
                        )
                        .returning({ id: favouriteResources.id })
                    return deleted.length > 0
                })
            })
        }

        toggleFavourite(
            userId: string,
            input: ResourceShortcutInput
        ): ReturnType<ResourceShortcutsRepositoryShape['toggleFavourite']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [inserted] = await db
                        .insert(favouriteResources)
                        .values({
                            userId,
                            kind: input.kind,
                            resourceId: input.resourceId,
                            name: input.name,
                            path: input.path,
                        })
                        .onConflictDoNothing({
                            target: [
                                favouriteResources.userId,
                                favouriteResources.kind,
                                favouriteResources.resourceId,
                            ],
                        })
                        .returning()
                    if (inserted !== undefined) {
                        return {
                            favourited: true,
                            favourite: toFavourite(inserted),
                        }
                    }
                    await db
                        .delete(favouriteResources)
                        .where(
                            and(
                                eq(favouriteResources.userId, userId),
                                eq(favouriteResources.kind, input.kind),
                                eq(
                                    favouriteResources.resourceId,
                                    input.resourceId
                                )
                            )
                        )
                    return { favourited: false, favourite: null }
                })
            })
        }
    }
}
