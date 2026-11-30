import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    pgTable,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { services } from '@deployer/nest-schema/global/project/deployment'
import { groups } from './group'

/**
 * A group-level dependency (docs/architecture/infrastructure-graph.md §11.1).
 *
 * A group declares that everything inside it depends on another group or service; every service
 * below inherits the edge. The service's own `service_dependencies` rows stay the leaf declaration.
 * Exactly one target is set, enforced by the check.
 */
export const groupDependencies = pgTable(
    'group_dependencies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        groupId: uuid('group_id')
            .notNull()
            .references(() => groups.id, { onDelete: 'cascade' }),
        dependsOnGroupId: uuid('depends_on_group_id').references(
            () => groups.id,
            { onDelete: 'cascade' }
        ),
        dependsOnServiceId: uuid('depends_on_service_id').references(
            () => services.id,
            { onDelete: 'cascade' }
        ),
        isRequired: boolean('is_required').notNull().default(true),
        createdAt: timestamp('created_at').notNull().defaultNow(),
    },
    (table) => [
        index('group_dependencies_group_idx').on(table.groupId),
        index('group_dependencies_target_group_idx').on(
            table.dependsOnGroupId
        ),
        index('group_dependencies_target_service_idx').on(
            table.dependsOnServiceId
        ),
        uniqueIndex('group_dependencies_target_uq').on(
            table.groupId,
            sql`coalesce(${table.dependsOnGroupId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
            sql`coalesce(${table.dependsOnServiceId}, '00000000-0000-0000-0000-000000000000'::uuid)`
        ),
        check(
            'group_dependencies_target_check',
            sql`((${table.dependsOnGroupId} IS NOT NULL)::int + (${table.dependsOnServiceId} IS NOT NULL)::int) = 1`
        ),
    ]
)

export type GroupDependencyRow = typeof groupDependencies.$inferSelect
export type GroupDependencyInsert = typeof groupDependencies.$inferInsert
