import { sql } from 'drizzle-orm'
import {
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { services } from './deployment'

/**
 * A service's own settings, one sparse row per key (`24-extensibility-program.md` §24.7.2 D1).
 *
 * A service value cannot live in `group_settings`: its `group_id` is a foreign key to `groups`, so a
 * write with a service id failed at the constraint and the Settings tab reverted silently. A column on
 * `services` was the other option; rows keep one key change sparse, attributable and lockable by the
 * resolver, exactly like the group tables already do.
 *
 * `env_kind` scopes an override to one environment kind; null applies to every environment.
 */
export const serviceSettings = pgTable(
    'service_settings',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        key: text('key').notNull(),
        envKind: text('env_kind'),
        value: jsonb('value').$type<unknown>().notNull(),
        /** Bumped on every write; the read model's optimistic `etag` includes it. */
        version: integer('version').notNull().default(0),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('service_settings_service_idx').on(table.serviceId),
        uniqueIndex('service_settings_scope_idx').on(
            table.serviceId,
            table.key,
            sql`coalesce(${table.envKind}, '*')`
        ),
    ]
)

export type ServiceSettingRow = typeof serviceSettings.$inferSelect
export type ServiceSettingInsert = typeof serviceSettings.$inferInsert
