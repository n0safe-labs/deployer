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

import { services } from '@deployer/nest-schema/global/project/deployment'

/**
 * A service's release policy — WHEN a release starts and what surrounds it.
 *
 * One row per service, replaced as a whole. The shape is owned by the project
 * contract (`releasePolicySchema`); this table stores it as JSONB because the
 * policy is a document, not a set of columns the queries filter on. The
 * `version` column is the optimistic-concurrency token the editor sends back.
 *
 * The policy's `scripts.before/after` are mirrored into the service's
 * `builder_config.preDeployCommand/postDeployCommand` when the row is written:
 * the runtime already reads those two fields, and this is their first writer.
 */
export const serviceReleasePolicies = pgTable(
    'service_release_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        /** The full policy document (`releasePolicySchema`). */
        policy: jsonb('policy').$type<unknown>().notNull(),
        /** Monotonic per service; the write must name the version it read. */
        version: integer('version').default(1).notNull(),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        uniqueIndex('service_release_policies_service_uniq').on(
            table.serviceId
        ),
        index('service_release_policies_updated_idx').on(table.updatedAt),
    ]
)

export type ServiceReleasePolicyRow = typeof serviceReleasePolicies.$inferSelect
export type NewServiceReleasePolicyRow =
    typeof serviceReleasePolicies.$inferInsert
