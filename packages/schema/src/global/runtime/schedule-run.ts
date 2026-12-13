import {
    boolean,
    index,
    integer,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { serviceScheduleRuns } from './schedule'

/**
 * The per-run ledger of a service schedule: the attempts the executor made and the
 * bounded output each one produced.
 *
 * It is separate from `service_schedule_runs` on purpose. A run is the one row the
 * history and the overlap probe read; an attempt is an execution detail, and output is
 * best-effort text that may arrive a moment after the container exits. Keeping them
 * apart means the hot run table stays small and a chatty job cannot make a run read
 * expensive.
 *
 * Deliberately not re-exported from `global/runtime/index.ts`: these tables are reached
 * by their own module and no other schema module should need them.
 */

export const scheduleRunLogStreamEnum = pgEnum('schedule_run_log_stream', [
    'stdout',
    'stderr',
    'system',
])

export const scheduleRunAttemptStatusEnum = pgEnum(
    'schedule_run_attempt_status',
    ['running', 'success', 'failed', 'timeout', 'skipped']
)

/** One captured output line of a run, addressed by a per-run sequence. */
export const scheduleRunLogs = pgTable(
    'schedule_run_logs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        runId: uuid('run_id')
            .notNull()
            .references(() => serviceScheduleRuns.id, { onDelete: 'cascade' }),
        /** The step that produced the line; `command` for the implicit single step. */
        stepName: text('step_name').default('command').notNull(),
        /** The step attempt that produced the line, 1-based. */
        attempt: integer('attempt').default(1).notNull(),
        /** Monotonic within the run; the resume cursor of the log read. */
        sequence: integer('sequence').notNull(),
        stream: scheduleRunLogStreamEnum('stream').notNull(),
        chunk: text('chunk').notNull(),
        /** The chunk was longer than the writer stores; only its head survives. */
        truncated: boolean('truncated').default(false).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('schedule_run_logs_run_sequence_uidx').on(
            table.runId,
            table.sequence
        ),
        index('schedule_run_logs_run_sequence_idx').on(
            table.runId,
            table.sequence
        ),
    ]
)

/** One container attempt of one step. A skipped step records the reason it did not run. */
export const scheduleRunAttempts = pgTable(
    'schedule_run_attempts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        runId: uuid('run_id')
            .notNull()
            .references(() => serviceScheduleRuns.id, { onDelete: 'cascade' }),
        stepName: text('step_name').default('command').notNull(),
        attempt: integer('attempt').notNull(),
        status: scheduleRunAttemptStatusEnum('status')
            .default('running')
            .notNull(),
        exitCode: integer('exit_code'),
        containerId: text('container_id'),
        /** The same sentence the run carries; never a raw engine payload. */
        error: text('error'),
        startedAt: timestamp('started_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('schedule_run_attempts_run_step_attempt_uidx').on(
            table.runId,
            table.stepName,
            table.attempt
        ),
        index('schedule_run_attempts_run_created_idx').on(
            table.runId,
            table.createdAt
        ),
    ]
)

export type ScheduleRunLogRow = typeof scheduleRunLogs.$inferSelect
export type NewScheduleRunLogRow = typeof scheduleRunLogs.$inferInsert
export type ScheduleRunAttemptRow = typeof scheduleRunAttempts.$inferSelect
export type NewScheduleRunAttemptRow = typeof scheduleRunAttempts.$inferInsert
