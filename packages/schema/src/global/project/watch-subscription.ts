import { sql } from 'drizzle-orm'
import {
    check,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'
import { organization } from '../identity/organization'

import { projects } from './deployment'

/**
 * WATCH SUBSCRIPTIONS (D05, migration 0193).
 *
 * ── WHY A WATCHED SERVICE CARRIES ITS PROJECT ───────────────────────────────
 * A service belongs to exactly one project, so the row stores both: the
 * project is the permission boundary and the fan-out key. When an activity
 * event lands, the delivery read joins subscriptions on
 * `(project_id, resource_kind, resource_id)` — the project half scopes it,
 * the resource half names the watched thing — without resolving the service
 * row at write time to learn which project it belongs to. For a watched
 * project, `project_id` and `resource_id` are the same id (the project is
 * its own watched resource).
 *
 * ── WHY `resource_id` IS TEXT ───────────────────────────────────────────────
 * The watched thing is a project or a service; naming its id as text keeps
 * one table for both kinds (`resource_kind` says which) instead of two
 * nullable FK columns. Visibility is still permission-checked at watch time
 * (`watch_not_visible`): the row is a subscription, not an access grant, and
 * a person who loses project access stops matching the fan-out because the
 * events they could receive are themselves permission-checked reads.
 *
 * ── WHY THE UNIQUE TRIPLE IS `(user, kind, resource)` ───────────────────────
 * Watching the same thing twice is one subscription, not two deliveries.
 * The unique index makes `watch` idempotent at the DB level: a retried or
 * double-clicked watch returns the existing row instead of a conflict the
 * client has to special-case, and `unwatch` names the same triple.
 *
 * ── TIMESTAMPS ──────────────────────────────────────────────────────────────
 * Plain `timestamp` (no time zone) with a JS default, like the neighbouring
 * project tables (`projects`, `variable_groups`).
 */

/** What can be watched. A watched service belongs to its project (above). */
export const watchSubscriptionResourceKinds = ['project', 'service'] as const
export type WatchSubscriptionResourceKind =
    (typeof watchSubscriptionResourceKinds)[number]

export const watchSubscriptions = pgTable(
    'watch_subscriptions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary, stamped from the caller at watch time. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        /** The watcher; cascade so a deleted account leaves no subscriptions. */
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /**
         * The watched thing's project. For `resource_kind='project'` this IS
         * the watched project; for `'service'` its owning project.
         */
        projectId: uuid('project_id')
            .notNull()
            .references(() => projects.id, { onDelete: 'cascade' }),
        resourceKind: text('resource_kind')
            .$type<WatchSubscriptionResourceKind>()
            .notNull(),
        /** Watched id as text: the project id itself, or a service id. */
        resourceId: text('resource_id').notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        check(
            'watch_subscriptions_resource_kind_check',
            sql`${table.resourceKind} in ('project', 'service')`
        ),
        // One subscription per (person, thing); `watch` upserts on this.
        uniqueIndex('watch_subscriptions_user_resource_uidx').on(
            table.userId,
            table.resourceKind,
            table.resourceId
        ),
        // "What am I watching", newest first.
        index('watch_subscriptions_user_created_idx').on(
            table.userId,
            table.createdAt
        ),
        // The delivery fan-out on an activity write: who watches this thing?
        index('watch_subscriptions_project_resource_idx').on(
            table.projectId,
            table.resourceKind,
            table.resourceId
        ),
    ]
)

export type WatchSubscriptionRow = typeof watchSubscriptions.$inferSelect
export type NewWatchSubscriptionRow = typeof watchSubscriptions.$inferInsert
