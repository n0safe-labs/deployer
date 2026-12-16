import {
    bigint,
    boolean,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { services } from '../project/deployment'

/**
 * Scheduled service-volume backups (G09 F4).
 *
 * One row per (service, volume): a cron expression, retention count and the
 * scheduler's last/next observations. Runs are an append-only ledger written
 * before the side effect and closed after it, so an interrupted run is visible
 * and never reported as a success.
 */
export const serviceVolumeBackupSchedules = pgTable(
    'service_volume_backup_schedules',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        volumeName: text('volume_name').notNull(),
        /** Five-field UTC cron expression; `nextRunAt` precomputes the next tick. */
        cron: text('cron').notNull(),
        enabled: boolean('enabled').notNull().default(true),
        /** Keep at most N completed archives for this volume. */
        retention: integer('retention').notNull().default(7),
        lastRunAt: timestamp('last_run_at', { withTimezone: true }),
        nextRunAt: timestamp('next_run_at', { withTimezone: true }),
        /** succeeded | failed | running */
        lastStatus: text('last_status').$type<
            'running' | 'succeeded' | 'failed'
        >(),
        lastError: text('last_error'),
        createdBy: text('created_by').notNull(),
        updatedBy: text('updated_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('service_volume_backup_schedules_service_volume_uidx').on(
            table.serviceId,
            table.volumeName
        ),
        index('service_volume_backup_schedules_due_idx').on(
            table.enabled,
            table.nextRunAt
        ),
    ]
)

export const serviceVolumeBackupRuns = pgTable(
    'service_volume_backup_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        scheduleId: uuid('schedule_id').references(
            () => serviceVolumeBackupSchedules.id,
            { onDelete: 'set null' }
        ),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        volumeName: text('volume_name').notNull(),
        /** scheduled | manual */
        triggerKind: text('trigger_kind')
            .$type<'scheduled' | 'manual'>()
            .notNull(),
        /** running | succeeded | failed */
        status: text('status')
            .$type<'running' | 'succeeded' | 'failed'>()
            .notNull()
            .default('running'),
        backupId: uuid('backup_id'),
        sizeBytes: bigint('size_bytes', { mode: 'number' })
            .notNull()
            .default(0),
        error: text('error'),
        startedAt: timestamp('started_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('service_volume_backup_runs_schedule_started_idx').on(
            table.scheduleId,
            table.startedAt
        ),
        index('service_volume_backup_runs_service_started_idx').on(
            table.serviceId,
            table.startedAt
        ),
    ]
)
