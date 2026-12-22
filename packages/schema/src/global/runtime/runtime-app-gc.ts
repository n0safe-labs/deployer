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
 * H02 F5: runtime-app GC run ledger and singleton lease state.
 *
 * Global GC is cross-tenant by design: the run ledger has no tenant column
 * (counts aggregate all organizations, and per-row audit rows carry the row
 * tenant), while the state singleton holds the compare-and-set lease that
 * makes one replica (or a manual run) the only active collector. No secret
 * values are stored here.
 */

export type RuntimeAppGcTrigger = 'manual' | 'scheduled' | 'dry_run'

export type RuntimeAppGcRunStatus =
    'running' | 'succeeded' | 'partial' | 'failed' | 'refused'

export const runtimeAppGcRuns = pgTable(
    'runtime_app_gc_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        trigger: text('trigger').$type<RuntimeAppGcTrigger>().notNull(),
        status: text('status').$type<RuntimeAppGcRunStatus>().notNull(),
        dryRun: boolean('dry_run').default(false).notNull(),
        cutoff: timestamp('cutoff', { withTimezone: true }),
        processesExpired: integer('processes_expired').default(0).notNull(),
        orphanContainersRemoved: integer('orphan_containers_removed')
            .default(0)
            .notNull(),
        jobsExpired: integer('jobs_expired').default(0).notNull(),
        scheduleRunsReconciled: integer('schedule_runs_reconciled')
            .default(0)
            .notNull(),
        portLeasesExpired: integer('port_leases_expired').default(0).notNull(),
        tasksExpired: integer('tasks_expired').default(0).notNull(),
        storageLeasesExpired: integer('storage_leases_expired')
            .default(0)
            .notNull(),
        secretLeasesExpired: integer('secret_leases_expired')
            .default(0)
            .notNull(),
        eventsPruned: integer('events_pruned').default(0).notNull(),
        batches: integer('batches').default(0).notNull(),
        truncated: boolean('truncated').default(false).notNull(),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        error: text('error'),
        details: jsonb('details')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        actorId: text('actor_id'),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
    },
    (table) => [
        index('runtime_app_gc_runs_started_idx').on(table.startedAt.desc()),
        index('runtime_app_gc_runs_status_started_idx').on(
            table.status,
            table.startedAt.desc()
        ),
        check(
            'runtime_app_gc_runs_trigger_check',
            sql`${table.trigger} IN ('manual', 'scheduled', 'dry_run')`
        ),
        check(
            'runtime_app_gc_runs_status_check',
            sql`${table.status} IN ('running', 'succeeded', 'partial', 'failed', 'refused')`
        ),
        check(
            'runtime_app_gc_runs_counts_check',
            sql`${table.processesExpired} >= 0 AND ${table.orphanContainersRemoved} >= 0 AND ${table.jobsExpired} >= 0 AND ${table.scheduleRunsReconciled} >= 0 AND ${table.portLeasesExpired} >= 0 AND ${table.tasksExpired} >= 0 AND ${table.storageLeasesExpired} >= 0 AND ${table.secretLeasesExpired} >= 0 AND ${table.eventsPruned} >= 0 AND ${table.batches} >= 0`
        ),
        check(
            'runtime_app_gc_runs_status_finished_check',
            sql`(${table.status} = 'running' AND ${table.finishedAt} IS NULL) OR (${table.status} <> 'running' AND ${table.finishedAt} IS NOT NULL)`
        ),
        check(
            'runtime_app_gc_runs_refused_check',
            sql`${table.status} <> 'refused' OR ${table.refusalCode} IS NOT NULL`
        ),
        check(
            'runtime_app_gc_runs_details_check',
            sql`jsonb_typeof(${table.details}) = 'object'`
        ),
    ]
)

export const runtimeAppGcState = pgTable(
    'runtime_app_gc_state',
    {
        id: text('id').primaryKey().default('global').notNull(),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        lastRunAt: timestamp('last_run_at', { withTimezone: true }),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_app_gc_state_lease_expires_idx').on(
            table.leaseExpiresAt
        ),
        check(
            'runtime_app_gc_state_singleton_check',
            sql`${table.id} = 'global'`
        ),
        check(
            'runtime_app_gc_state_lease_check',
            sql`(${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL) OR (${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL)`
        ),
    ]
)

export type RuntimeAppGcRunRow = typeof runtimeAppGcRuns.$inferSelect
export type RuntimeAppGcRunInsert = typeof runtimeAppGcRuns.$inferInsert
export type RuntimeAppGcStateRow = typeof runtimeAppGcState.$inferSelect
export type RuntimeAppGcStateInsert = typeof runtimeAppGcState.$inferInsert
