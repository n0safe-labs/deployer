import {
    bigserial,
    boolean,
    check,
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

/**
 * G10: durable container terminal/exec session history.
 *
 * `terminal_sessions` holds one row per opened shell (metadata + close state),
 * `terminal_session_events` holds the bounded, redacted event stream so a
 * replay still works after the replica that opened the shell restarts.
 *
 * `session_id` is plain text with no foreign key cascade surprises: the history
 * ledger outlives the session row and the container it named. Event data is
 * capped by the writer (truncated + redacted flags are stored, not inferred).
 */
export const terminalSessions = pgTable(
    'terminal_sessions',
    {
        sessionId: text('session_id').primaryKey(),
        containerId: text('container_id').notNull(),
        nodeId: text('node_id'),
        shell: text('shell').notNull(),
        user: text('user').notNull(),
        workingDir: text('working_dir').notNull(),
        openedByUserId: text('opened_by_user_id'),
        openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
        closedAt: timestamp('closed_at', { withTimezone: true }),
        closeReason: text('close_reason'),
        status: text('status').$type<'open' | 'closed'>().notNull(),
        latestSequence: integer('latest_sequence').notNull().default(0),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index('terminal_sessions_container_opened_idx').on(
            table.containerId,
            table.openedAt
        ),
        check(
            'terminal_sessions_status_check',
            sql`${table.status} IN ('open', 'closed')`
        ),
    ]
)

export const terminalSessionEvents = pgTable(
    'terminal_session_events',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        sessionId: text('session_id').notNull(),
        sequence: integer('sequence').notNull(),
        occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
        type: text('type')
            .$type<'output' | 'status' | 'error' | 'input' | 'exit'>()
            .notNull(),
        data: text('data').notNull(),
        truncated: boolean('truncated').notNull().default(false),
        exitCode: integer('exit_code'),
        redacted: boolean('redacted').notNull().default(false),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        uniqueIndex('terminal_session_events_session_sequence_uq').on(
            table.sessionId,
            table.sequence
        ),
        index('terminal_session_events_session_id_idx').on(table.sessionId),
        check(
            'terminal_session_events_type_check',
            sql`${table.type} IN ('output', 'status', 'error', 'input', 'exit')`
        ),
    ]
)

export type TerminalSessionRow = typeof terminalSessions.$inferSelect
export type NewTerminalSessionRow = typeof terminalSessions.$inferInsert
export type TerminalSessionEventRow = typeof terminalSessionEvents.$inferSelect
export type NewTerminalSessionEventRow =
    typeof terminalSessionEvents.$inferInsert
