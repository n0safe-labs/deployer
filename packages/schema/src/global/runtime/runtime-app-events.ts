import { sql } from 'drizzle-orm'
import {
    bigserial,
    check,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * G04: ordered runtime-app event stream.
 */

export type RuntimeAppEventCategory =
    'lifecycle' | 'child' | 'job' | 'schedule' | 'custom'
export type RuntimeAppEventSource =
    'publish' | 'process' | 'job' | 'schedule' | 'system'

export const runtimeAppEvents = pgTable(
    'runtime_app_events',
    {
        sequence: bigserial('sequence', { mode: 'number' }).primaryKey(),
        eventId: text('event_id').notNull(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id'),
        nodeId: text('node_id'),
        type: text('type').notNull(),
        category: text('category').$type<RuntimeAppEventCategory>().notNull(),
        source: text('source')
            .$type<RuntimeAppEventSource>()
            .default('publish')
            .notNull(),
        payload: jsonb('payload')
            .default(sql`'{}'::jsonb`)
            .notNull(),
        publishedAt: timestamp('published_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_events_event_id_uidx').on(table.eventId),
        index('runtime_app_events_scope_sequence_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.sequence
        ),
        index('runtime_app_events_scope_published_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.publishedAt
        ),
        index('runtime_app_events_category_sequence_idx').on(
            table.category,
            table.sequence
        ),
        index('runtime_app_events_org_published_idx').on(
            table.organizationId,
            table.publishedAt
        ),
        check(
            'runtime_app_events_category_check',
            sql`${table.category} IN ('lifecycle', 'child', 'job', 'schedule', 'custom')`
        ),
        check(
            'runtime_app_events_source_check',
            sql`${table.source} IN ('publish', 'process', 'job', 'schedule', 'system')`
        ),
        check(
            'runtime_app_events_type_check',
            sql`char_length(${table.type}) BETWEEN 1 AND 160`
        ),
        check(
            'runtime_app_events_event_id_check',
            sql`char_length(${table.eventId}) BETWEEN 1 AND 128`
        ),
    ]
)

export type RuntimeAppEventRow = typeof runtimeAppEvents.$inferSelect
export type RuntimeAppEventInsert = typeof runtimeAppEvents.$inferInsert
