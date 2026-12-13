import { sql } from 'drizzle-orm'
import {
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'

/**
 * The caller's own resource shortcuts: recents and favourites (migrations
 * 0195 and 0196).
 *
 * ── WHY RECENTS AND FAVOURITES SHARE ONE FILE ───────────────────────────────
 * They are the same fact read two ways: "what did I open lately" (a bounded,
 * self-pruning history) and "what do I keep" (a deliberate, unbounded pin).
 * Both key on `(user_id, kind, resource_id)` and carry the same name/path
 * snapshots, so the vocabulary — and the rename-safety argument below —
 * belongs to one module. The tables stay separate because their lifecycles
 * do: a recent expires by displacement, a favourite never does.
 *
 * ── WHY THE RESOURCE IS FOLDED TO (KIND, RESOURCE_ID) TEXT ──────────────────
 * A recent or favourite can name a service, a release, an incident, a
 * project or a future kind this schema has never heard of. `kind` is the
 * caller's vocabulary (bounded by the API, not by a CHECK list) and
 * `resource_id` is that kind's own id as text — services and releases use
 * uuids, other kinds may not. An FK per kind would be one table per feature.
 *
 * ── WHY NAME AND PATH ARE SNAPSHOTS ─────────────────────────────────────────
 * The row is a shortcut, not a join: the screen renders the name as it was
 * when the resource was last opened, and re-recording an open refreshes the
 * snapshot. When the resource itself is renamed upstream the stale snapshot
 * is cosmetic (the link still resolves by id); when it is deleted the
 * shortcut answers 404 at the destination, which is the honest outcome for
 * a history entry. Favourites key on the id for the same reason: a renamed
 * service stays favourited, and only an explicit unfavourite removes it.
 *
 * ── WHY RECENTS HAVE NO `created_at` ────────────────────────────────────────
 * A recent's only clock is `last_opened_at`: the list, the prune and the
 * upsert all order by it, and a creation time nothing reads would be a
 * second answer to "when". The prune keeps the newest 50 per user in the
 * same transaction as the upsert (BFF repository), bounded by the
 * `(user_id, last_opened_at DESC)` index.
 *
 * The ownership registry entries (`recent_resources: bff`,
 * `favourite_resources: bff`) and the platform barrel export land with the
 * integration snippet (see the D06 report).
 */

/** One entry of the caller's bounded recent history (migration 0195). */
export const recentResources = pgTable(
    'recent_resources',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /** The caller's resource kind (`service`, `release`, …); API-bounded. */
        kind: text('kind').notNull(),
        /** The resource's own id, as text (uuid for most kinds). */
        resourceId: text('resource_id').notNull(),
        /** Snapshot of the display name at the last open. */
        name: text('name').notNull(),
        /** Snapshot of the console path at the last open. */
        path: text('path').notNull(),
        lastOpenedAt: timestamp('last_opened_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
        /** Opens recorded for this (kind, resource); starts at 1. */
        openCount: integer('open_count').notNull().default(1),
    },
    (table) => [
        uniqueIndex('recent_resources_user_kind_resource_uidx').on(
            table.userId,
            table.kind,
            table.resourceId
        ),
        index('recent_resources_user_last_opened_idx').on(
            table.userId,
            table.lastOpenedAt.desc()
        ),
        check(
            'recent_resources_open_count_check',
            sql`${table.openCount} >= 1`
        ),
        check(
            'recent_resources_kind_check',
            sql`char_length(${table.kind}) > 0 AND char_length(${table.kind}) <= 64`
        ),
        check(
            'recent_resources_resource_id_check',
            sql`char_length(${table.resourceId}) > 0 AND char_length(${table.resourceId}) <= 200`
        ),
        check(
            'recent_resources_name_check',
            sql`char_length(${table.name}) > 0 AND char_length(${table.name}) <= 200`
        ),
        check(
            'recent_resources_path_check',
            sql`char_length(${table.path}) > 0 AND char_length(${table.path}) <= 500`
        ),
    ]
)

/** One pinned resource of the caller (migration 0196). */
export const favouriteResources = pgTable(
    'favourite_resources',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /** The caller's resource kind (`service`, `release`, …); API-bounded. */
        kind: text('kind').notNull(),
        /** The resource's own id, as text — the rename-safe identity. */
        resourceId: text('resource_id').notNull(),
        /** Snapshot of the display name when favourited. */
        name: text('name').notNull(),
        /** Snapshot of the console path when favourited. */
        path: text('path').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('favourite_resources_user_kind_resource_uidx').on(
            table.userId,
            table.kind,
            table.resourceId
        ),
        index('favourite_resources_user_created_idx').on(
            table.userId,
            table.createdAt.desc()
        ),
        check(
            'favourite_resources_kind_check',
            sql`char_length(${table.kind}) > 0 AND char_length(${table.kind}) <= 64`
        ),
        check(
            'favourite_resources_resource_id_check',
            sql`char_length(${table.resourceId}) > 0 AND char_length(${table.resourceId}) <= 200`
        ),
        check(
            'favourite_resources_name_check',
            sql`char_length(${table.name}) > 0 AND char_length(${table.name}) <= 200`
        ),
        check(
            'favourite_resources_path_check',
            sql`char_length(${table.path}) > 0 AND char_length(${table.path}) <= 500`
        ),
    ]
)

export type RecentResourceRow = typeof recentResources.$inferSelect
export type NewRecentResourceRow = typeof recentResources.$inferInsert
export type FavouriteResourceRow = typeof favouriteResources.$inferSelect
export type NewFavouriteResourceRow = typeof favouriteResources.$inferInsert
