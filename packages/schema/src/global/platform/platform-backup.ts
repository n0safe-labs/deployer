import { sql } from 'drizzle-orm'
import {
    bigint,
    boolean,
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * The platform's own control-plane backup schedule (C04).
 *
 * ── WHY ONE ROW, AND WHY `id = 'default'` ───────────────────────────────────
 * A deployment has exactly one control-plane Postgres, so it has exactly one
 * schedule. The fixed primary key makes a second row impossible instead of
 * making "which row is authoritative" a query-time question.
 *
 * ── WHY THE SCHEDULE IS STORED HERE AND NOT IN THE ENV ──────────────────────
 * The environment remains the fallback for the runtime's own environment-first
 * scheduler, but a schedule an operator changes from the console must survive a
 * deploy and be readable by every replica. The row is the truth the BFF's
 * scheduler loop reads through the orchestrator platform contract; the
 * destination credentials stay in the environment (`BACKUP_S3_*`) because
 * secrets do not belong in a queryable row.
 *
 * ── WHAT THE ROW DOES NOT CLAIM ─────────────────────────────────────────────
 * `last_*` columns are observations, not a promise. A run that failed is
 * recorded with `last_error`; the backup archives themselves live in the
 * runtime's volume/destinations and are never mirrored here.
 */
export const platformBackupSchedules = pgTable(
    'platform_backup_schedules',
    {
        /** The singleton: always `default`. */
        id: text('id').primaryKey().notNull().default('default'),
        enabled: boolean('enabled').notNull().default(false),
        /** Cadence for the BFF scheduler. 24 h by default. */
        intervalSeconds: integer('interval_seconds').notNull().default(86_400),
        /** How many COMPLETED backups automatic retention keeps. */
        retentionKeep: integer('retention_keep').notNull().default(7),
        /** Run a scratch-database drill after every scheduled backup. */
        drillAfter: boolean('drill_after').notNull().default(true),
        /** Set while a scheduler tick owns the row; a stale lease is stealable. */
        leaseOwner: text('lease_owner'),
        leaseUntil: timestamp('lease_until', { withTimezone: true }),
        lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
        lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
        /** The runtime backup id of the last successful scheduled run. */
        lastBackupId: uuid('last_backup_id'),
        /** A safe sentence; credentials and archive contents never appear here. */
        lastError: text('last_error'),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        check(
            'platform_backup_schedules_singleton_check',
            sql`${table.id} = 'default'`
        ),
        check(
            'platform_backup_schedules_interval_check',
            sql`${table.intervalSeconds} BETWEEN 300 AND 2678400`
        ),
        check(
            'platform_backup_schedules_retention_check',
            sql`${table.retentionKeep} BETWEEN 1 AND 100`
        ),
    ]
)

export type PlatformBackupScheduleRow =
    typeof platformBackupSchedules.$inferSelect
export type PlatformBackupScheduleInsert =
    typeof platformBackupSchedules.$inferInsert

export type PlatformBackupRunTrigger = 'scheduled' | 'manual'
export type PlatformBackupRunStatus = 'running' | 'completed' | 'failed'
export type PlatformBackupDrillStatus = 'not-requested' | 'passed' | 'failed'

/**
 * Every attempt the BFF initiated (scheduled or manual), including failures.
 *
 * ── WHY THIS IS NOT A COPY OF THE RUNTIME'S BACKUP LIST ─────────────────────
 * The runtime list answers "which archives exist". This ledger answers "what did
 * the control plane try to do, when, and what happened" — including a tick whose
 * credential was refused and which therefore never produced an archive. Those
 * two questions have different sources of truth, and conflating them would let a
 * failed attempt disappear from the screen.
 */
export const platformBackupRuns = pgTable(
    'platform_backup_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        scheduleId: text('schedule_id').notNull().default('default'),
        trigger: text('trigger').$type<PlatformBackupRunTrigger>().notNull(),
        status: text('status').$type<PlatformBackupRunStatus>().notNull(),
        /** The runtime archive id once the dump succeeded. */
        backupId: uuid('backup_id'),
        sizeBytes: bigint('size_bytes', { mode: 'number' }),
        sha256: text('sha256'),
        drillStatus: text('drill_status')
            .$type<PlatformBackupDrillStatus>()
            .notNull()
            .default('not-requested'),
        drillMessage: text('drill_message'),
        /** Completed backups pruned by the retention step, 0 when none. */
        pruned: integer('pruned').notNull().default(0),
        /** A safe sentence; the database password is never part of it. */
        error: text('error'),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
    },
    (table) => [
        index('platform_backup_runs_started_idx').on(
            table.startedAt.desc(),
            table.id.desc()
        ),
        index('platform_backup_runs_backup_idx').on(table.backupId),
    ]
)

export type PlatformBackupRunRow = typeof platformBackupRuns.$inferSelect
export type PlatformBackupRunInsert = typeof platformBackupRuns.$inferInsert
