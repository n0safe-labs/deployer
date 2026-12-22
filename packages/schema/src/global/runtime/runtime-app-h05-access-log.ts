import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * H05 Feature 4: app-log emit → log-drain checkpoint/runs and multi-source
 * access-log source state/run ledgers. No secret material is stored here.
 */

export type RuntimeAppLogDrainRunStatus =
    'running' | 'succeeded' | 'partial' | 'failed' | 'refused' | 'skipped'

export const runtimeAppLogDrainState = pgTable(
    'runtime_app_log_drain_state',
    {
        id: text('id').primaryKey().notNull(),
        cursorReceivedAt: timestamp('cursor_received_at', {
            withTimezone: true,
        }),
        cursorId: text('cursor_id'),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        lastRunAt: timestamp('last_run_at', { withTimezone: true }),
        lastError: text('last_error'),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_app_log_drain_state_lease_idx').on(table.leaseExpiresAt),
        check(
            'runtime_app_log_drain_state_cursor_check',
            sql`(${table.cursorReceivedAt} IS NULL AND ${table.cursorId} IS NULL) OR (${table.cursorReceivedAt} IS NOT NULL AND ${table.cursorId} IS NOT NULL)`
        ),
        check(
            'runtime_app_log_drain_state_lease_check',
            sql`(${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL) OR (${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL)`
        ),
    ]
)

export const runtimeAppLogDrainRuns = pgTable(
    'runtime_app_log_drain_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        status: text('status').$type<RuntimeAppLogDrainRunStatus>().notNull(),
        scanned: integer('scanned').default(0).notNull(),
        enqueued: integer('enqueued').default(0).notNull(),
        batches: integer('batches').default(0).notNull(),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        error: text('error'),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_app_log_drain_runs_started_idx').on(
            table.startedAt.desc()
        ),
        index('runtime_app_log_drain_runs_status_started_idx').on(
            table.status,
            table.startedAt.desc()
        ),
        check(
            'runtime_app_log_drain_runs_status_check',
            sql`${table.status} IN ('running', 'succeeded', 'partial', 'failed', 'refused', 'skipped')`
        ),
        check(
            'runtime_app_log_drain_runs_counts_check',
            sql`${table.scanned} >= 0 AND ${table.enqueued} >= 0 AND ${table.batches} >= 0`
        ),
        check(
            'runtime_app_log_drain_runs_refused_check',
            sql`${table.status} <> 'refused' OR ${table.refusalCode} IS NOT NULL`
        ),
    ]
)

export const ACCESS_LOG_SOURCE_NAMES = [
    'traefik',
    'docker',
    'kubernetes',
    'nomad',
] as const
export type AccessLogSourceName = (typeof ACCESS_LOG_SOURCE_NAMES)[number]

export const ACCESS_LOG_SOURCE_RUN_STATUSES = [
    'succeeded',
    'partial',
    'failed',
    'skipped',
    'refused',
] as const
export type AccessLogSourceRunStatus =
    (typeof ACCESS_LOG_SOURCE_RUN_STATUSES)[number]

export const runtimeAccessLogSourceState = pgTable(
    'runtime_access_log_source_state',
    {
        source: text('source').$type<AccessLogSourceName>().primaryKey(),
        enabled: boolean('enabled').default(true).notNull(),
        lastRunAt: timestamp('last_run_at', { withTimezone: true }),
        lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
        lastError: text('last_error'),
        refusalReason: text('refusal_reason'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        cursor: jsonb('cursor').$type<Record<string, unknown>>(),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_access_log_source_state_lease_idx').on(
            table.leaseExpiresAt
        ),
        check(
            'runtime_access_log_source_state_source_check',
            sql`${table.source} IN ('traefik', 'docker', 'kubernetes', 'nomad')`
        ),
        check(
            'runtime_access_log_source_state_lease_check',
            sql`(${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL) OR (${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL)`
        ),
        check(
            'runtime_access_log_source_state_cursor_check',
            sql`${table.cursor} IS NULL OR jsonb_typeof(${table.cursor}) = 'object'`
        ),
    ]
)

export const runtimeAccessLogSourceRuns = pgTable(
    'runtime_access_log_source_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        source: text('source').$type<AccessLogSourceName>().notNull(),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        status: text('status').$type<AccessLogSourceRunStatus>().notNull(),
        parsed: integer('parsed').default(0).notNull(),
        persisted: integer('persisted').default(0).notNull(),
        skipped: integer('skipped').default(0).notNull(),
        malformed: integer('malformed').default(0).notNull(),
        error: text('error'),
        refusalReason: text('refusal_reason'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_access_log_source_runs_source_started_idx').on(
            table.source,
            table.startedAt.desc()
        ),
        index('runtime_access_log_source_runs_created_idx').on(table.createdAt),
        check(
            'runtime_access_log_source_runs_source_check',
            sql`${table.source} IN ('traefik', 'docker', 'kubernetes', 'nomad')`
        ),
        check(
            'runtime_access_log_source_runs_status_check',
            sql`${table.status} IN ('succeeded', 'partial', 'failed', 'skipped', 'refused')`
        ),
        check(
            'runtime_access_log_source_runs_counts_check',
            sql`${table.parsed} >= 0 AND ${table.persisted} >= 0 AND ${table.skipped} >= 0 AND ${table.malformed} >= 0`
        ),
        check(
            'runtime_access_log_source_runs_refused_check',
            sql`${table.status} <> 'refused' OR ${table.refusalReason} IS NOT NULL`
        ),
    ]
)

export type RuntimeAppLogDrainStateRow =
    typeof runtimeAppLogDrainState.$inferSelect
export type RuntimeAppLogDrainStateInsert =
    typeof runtimeAppLogDrainState.$inferInsert
export type RuntimeAppLogDrainRunRow =
    typeof runtimeAppLogDrainRuns.$inferSelect
export type RuntimeAccessLogSourceStateRow =
    typeof runtimeAccessLogSourceState.$inferSelect
export type RuntimeAccessLogSourceRunRow =
    typeof runtimeAccessLogSourceRuns.$inferSelect
