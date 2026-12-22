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
 * H05 F3: scheduled metric-history lease/checkpoint/run ledger and Kubernetes /
 * Nomad log/metric collector state, cursors and run ledger.
 *
 * Collector state is platform-wide runtime state (no tenant columns); tenant
 * ownership is resolved per collected row from `deployer.*` labels plus the
 * `services` table before anything is written to tenant-scoped stores.
 * No secret values are stored here.
 */

export type RuntimeMetricHistoryRunStatus =
    'succeeded' | 'partial' | 'failed' | 'skipped' | 'refused'

export type RuntimeCollectorId =
    'kubernetes-logs' | 'kubernetes-metrics' | 'nomad-logs' | 'nomad-metrics'
export type RuntimeCollectorProvider = 'kubernetes' | 'nomad'
export type RuntimeCollectorKind = 'logs' | 'metrics'
export type RuntimeCollectorRunStatus =
    'succeeded' | 'partial' | 'failed' | 'skipped' | 'refused'

export const runtimeMetricHistoryState = pgTable(
    'runtime_metric_history_state',
    {
        id: text('id').primaryKey().default('metric-history').notNull(),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        checkpoint: jsonb('checkpoint').$type<Record<string, unknown>>(),
        lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
        lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }),
        lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
        lastError: text('last_error'),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_metric_history_state_lease_expires_idx').on(
            table.leaseExpiresAt
        ),
        check(
            'runtime_metric_history_state_singleton_check',
            sql`${table.id} = 'metric-history'`
        ),
        check(
            'runtime_metric_history_state_lease_check',
            sql`(${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL) OR (${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL)`
        ),
        check(
            'runtime_metric_history_state_checkpoint_check',
            sql`${table.checkpoint} IS NULL OR jsonb_typeof(${table.checkpoint}) = 'object'`
        ),
    ]
)

export const runtimeMetricHistoryRuns = pgTable(
    'runtime_metric_history_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        status: text('status').$type<RuntimeMetricHistoryRunStatus>().notNull(),
        samples: integer('samples').default(0).notNull(),
        rollups: integer('rollups').default(0).notNull(),
        prunedRaw: integer('pruned_raw').default(0).notNull(),
        prunedRollups: integer('pruned_rollups').default(0).notNull(),
        error: text('error'),
        refusalReason: text('refusal_reason'),
        dependency: text('dependency'),
        leaseOwner: text('lease_owner'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_metric_history_runs_started_idx').on(
            table.startedAt.desc()
        ),
        index('runtime_metric_history_runs_status_started_idx').on(
            table.status,
            table.startedAt.desc()
        ),
        check(
            'runtime_metric_history_runs_status_check',
            sql`${table.status} IN ('succeeded', 'partial', 'failed', 'skipped', 'refused')`
        ),
        check(
            'runtime_metric_history_runs_counts_check',
            sql`${table.samples} >= 0 AND ${table.rollups} >= 0 AND ${table.prunedRaw} >= 0 AND ${table.prunedRollups} >= 0`
        ),
        check(
            'runtime_metric_history_runs_refused_check',
            sql`${table.status} <> 'refused' OR ${table.refusalReason} IS NOT NULL`
        ),
    ]
)

export const runtimeCollectorState = pgTable(
    'runtime_collector_state',
    {
        collectorId: text('collector_id')
            .$type<RuntimeCollectorId>()
            .primaryKey()
            .notNull(),
        provider: text('provider').$type<RuntimeCollectorProvider>().notNull(),
        kind: text('kind').$type<RuntimeCollectorKind>().notNull(),
        enabled: boolean('enabled').default(true).notNull(),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        cursor: jsonb('cursor').$type<Record<string, unknown>>(),
        checkpoint: jsonb('checkpoint').$type<Record<string, unknown>>(),
        lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
        lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }),
        lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
        lastError: text('last_error'),
        refusalReason: text('refusal_reason'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_collector_state_lease_expires_idx').on(
            table.leaseExpiresAt
        ),
        check(
            'runtime_collector_state_collector_id_check',
            sql`${table.collectorId} IN ('kubernetes-logs', 'kubernetes-metrics', 'nomad-logs', 'nomad-metrics')`
        ),
        check(
            'runtime_collector_state_provider_check',
            sql`${table.provider} IN ('kubernetes', 'nomad')`
        ),
        check(
            'runtime_collector_state_kind_check',
            sql`${table.kind} IN ('logs', 'metrics')`
        ),
        check(
            'runtime_collector_state_lease_check',
            sql`(${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL) OR (${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL)`
        ),
        check(
            'runtime_collector_state_cursor_check',
            sql`${table.cursor} IS NULL OR jsonb_typeof(${table.cursor}) = 'object'`
        ),
        check(
            'runtime_collector_state_checkpoint_check',
            sql`${table.checkpoint} IS NULL OR jsonb_typeof(${table.checkpoint}) = 'object'`
        ),
    ]
)

export const runtimeCollectorRuns = pgTable(
    'runtime_collector_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        collectorId: text('collector_id').$type<RuntimeCollectorId>().notNull(),
        provider: text('provider').$type<RuntimeCollectorProvider>().notNull(),
        kind: text('kind').$type<RuntimeCollectorKind>().notNull(),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        status: text('status').$type<RuntimeCollectorRunStatus>().notNull(),
        counts: jsonb('counts')
            .$type<Record<string, number>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        error: text('error'),
        refusalReason: text('refusal_reason'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        leaseOwner: text('lease_owner'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_collector_runs_collector_started_idx').on(
            table.collectorId,
            table.startedAt.desc()
        ),
        index('runtime_collector_runs_status_started_idx').on(
            table.status,
            table.startedAt.desc()
        ),
        check(
            'runtime_collector_runs_collector_id_check',
            sql`${table.collectorId} IN ('kubernetes-logs', 'kubernetes-metrics', 'nomad-logs', 'nomad-metrics')`
        ),
        check(
            'runtime_collector_runs_provider_check',
            sql`${table.provider} IN ('kubernetes', 'nomad')`
        ),
        check(
            'runtime_collector_runs_kind_check',
            sql`${table.kind} IN ('logs', 'metrics')`
        ),
        check(
            'runtime_collector_runs_status_check',
            sql`${table.status} IN ('succeeded', 'partial', 'failed', 'skipped', 'refused')`
        ),
        check(
            'runtime_collector_runs_counts_check',
            sql`jsonb_typeof(${table.counts}) = 'object'`
        ),
        check(
            'runtime_collector_runs_refused_check',
            sql`${table.status} <> 'refused' OR ${table.refusalReason} IS NOT NULL`
        ),
    ]
)

export type RuntimeMetricHistoryStateRow =
    typeof runtimeMetricHistoryState.$inferSelect
export type RuntimeMetricHistoryStateInsert =
    typeof runtimeMetricHistoryState.$inferInsert
export type RuntimeMetricHistoryRunRow =
    typeof runtimeMetricHistoryRuns.$inferSelect
export type RuntimeMetricHistoryRunInsert =
    typeof runtimeMetricHistoryRuns.$inferInsert
export type RuntimeCollectorStateRow = typeof runtimeCollectorState.$inferSelect
export type RuntimeCollectorStateInsert =
    typeof runtimeCollectorState.$inferInsert
export type RuntimeCollectorRunRow = typeof runtimeCollectorRuns.$inferSelect
export type RuntimeCollectorRunInsert = typeof runtimeCollectorRuns.$inferInsert
