import { sql } from 'drizzle-orm'
import {
    bigint,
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
 * H05 F5: durable runtime config/flags watch heads, retained event history and
 * opaque server-issued cursors. Tenant/scope identity is derived from verified
 * workload claims; no secret material is stored here.
 */

export type RuntimeAppWatchKind = 'config' | 'flags'

export const runtimeAppWatchHeads = pgTable(
    'runtime_app_watch_heads',
    {
        scopeKey: text('scope_key').primaryKey(),
        kind: text('kind').$type<RuntimeAppWatchKind>().notNull(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id'),
        deploymentId: text('deployment_id'),
        workloadId: text('workload_id'),
        subjectKey: text('subject_key').default('').notNull(),
        revision: text('revision').notNull(),
        etag: text('etag').notNull(),
        lastModified: timestamp('last_modified', {
            withTimezone: true,
        }).notNull(),
        sequence: bigint('sequence', { mode: 'number' }).default(0).notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_app_watch_heads_org_kind_idx').on(
            table.organizationId,
            table.kind,
            table.scopeKey
        ),
        check(
            'runtime_app_watch_heads_kind_check',
            sql`${table.kind} IN ('config', 'flags')`
        ),
        check(
            'runtime_app_watch_heads_sequence_check',
            sql`${table.sequence} >= 0`
        ),
        check(
            'runtime_app_watch_heads_scope_key_check',
            sql`char_length(${table.scopeKey}) BETWEEN 1 AND 1024`
        ),
    ]
)

export const runtimeAppWatchEvents = pgTable(
    'runtime_app_watch_events',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        scopeKey: text('scope_key')
            .notNull()
            .references(() => runtimeAppWatchHeads.scopeKey, {
                onDelete: 'cascade',
            }),
        kind: text('kind').$type<RuntimeAppWatchKind>().notNull(),
        organizationId: text('organization_id').notNull(),
        sequence: bigint('sequence', { mode: 'number' }).notNull(),
        revision: text('revision').notNull(),
        etag: text('etag').notNull(),
        changedKeys: jsonb('changed_keys')
            .$type<string[]>()
            .default(sql`'[]'::jsonb`)
            .notNull(),
        event: jsonb('event').$type<Record<string, unknown>>().notNull(),
        lastModified: timestamp('last_modified', {
            withTimezone: true,
        }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_watch_events_scope_sequence_uidx').on(
            table.scopeKey,
            table.sequence
        ),
        index('runtime_app_watch_events_scope_sequence_idx').on(
            table.scopeKey,
            table.sequence
        ),
        index('runtime_app_watch_events_created_idx').on(table.createdAt),
        check(
            'runtime_app_watch_events_kind_check',
            sql`${table.kind} IN ('config', 'flags')`
        ),
        check(
            'runtime_app_watch_events_sequence_check',
            sql`${table.sequence} > 0`
        ),
        check(
            'runtime_app_watch_events_changed_keys_check',
            sql`jsonb_typeof(${table.changedKeys}) = 'array'`
        ),
        check(
            'runtime_app_watch_events_event_check',
            sql`jsonb_typeof(${table.event}) = 'object'`
        ),
    ]
)

export const runtimeAppWatchCursors = pgTable(
    'runtime_app_watch_cursors',
    {
        id: text('id').primaryKey(),
        kind: text('kind').$type<RuntimeAppWatchKind>().notNull(),
        scopeKey: text('scope_key').notNull(),
        organizationId: text('organization_id').notNull(),
        lastSequence: bigint('last_sequence', { mode: 'number' }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    },
    (table) => [
        index('runtime_app_watch_cursors_scope_idx').on(
            table.scopeKey,
            table.kind,
            table.lastSequence
        ),
        index('runtime_app_watch_cursors_expires_idx').on(table.expiresAt),
        check(
            'runtime_app_watch_cursors_kind_check',
            sql`${table.kind} IN ('config', 'flags')`
        ),
        check(
            'runtime_app_watch_cursors_id_check',
            sql`char_length(${table.id}) BETWEEN 8 AND 512 AND left(${table.id}, 5) = 'wcur_'`
        ),
        check(
            'runtime_app_watch_cursors_last_sequence_check',
            sql`${table.lastSequence} >= 0`
        ),
    ]
)

export type RuntimeAppWatchHeadRow = typeof runtimeAppWatchHeads.$inferSelect
export type RuntimeAppWatchEventRow = typeof runtimeAppWatchEvents.$inferSelect
export type RuntimeAppWatchCursorRow =
    typeof runtimeAppWatchCursors.$inferSelect
