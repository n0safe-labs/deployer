import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/**
 * The durable setup run. This is a journal, not the decision source:
 * `node_config.setupState` remains the boot projection. One row per run.
 */
export const setupRun = sqliteTable('setup_run', {
    runId: text('run_id').primaryKey(),
    revision: integer('revision').notNull().default(0),
    appliedRevision: integer('applied_revision'),
    status: text('status', {
        enum: [
            'idle',
            'draft',
            'ready',
            'applying',
            'succeeded',
            'failed',
            'cancelled',
        ],
    })
        .notNull()
        .default('idle'),
    phase: text('phase', {
        enum: [
            'preflight',
            'clustering',
            'installing',
            'booting',
            'handover',
            'verifying',
            'withdrawn',
        ],
    }),
    failedPhase: text('failed_phase', {
        enum: [
            'preflight',
            'clustering',
            'installing',
            'booting',
            'handover',
            'verifying',
        ],
    }),
    operationId: text('operation_id'),
    attempt: integer('attempt').notNull().default(0),
    configurationJson: text('configuration_json', { mode: 'json' }).$type<
        Record<string, unknown>
    >(),
    configurationHash: text('configuration_hash'),
    terminalType: text('terminal_type', {
        enum: ['succeeded', 'failed', 'cancelled'],
    }),
    terminalRevision: integer('terminal_revision'),
    terminalMessage: text('terminal_message'),
    gateOpenedAt: text('gate_opened_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
})

export const setupRunStep = sqliteTable('setup_run_step', {
    id: text('id').primaryKey(),
    runId: text('run_id').notNull(),
    stepId: text('step_id').notNull(),
    status: text('status', {
        enum: ['pending', 'in_progress', 'completed', 'failed', 'skipped'],
    })
        .notNull()
        .default('pending'),
    logs: text('logs', { mode: 'json' }).$type<string[]>(),
    durationMs: integer('duration_ms'),
    error: text('error'),
    seq: integer('seq').notNull().default(0),
})

export const setupRunOperation = sqliteTable('setup_run_operation', {
    operationId: text('operation_id').primaryKey(),
    runId: text('run_id').notNull(),
    revision: integer('revision').notNull(),
    attempt: integer('attempt').notNull().default(0),
    state: text('state', {
        enum: ['started', 'succeeded', 'failed', 'cancelled'],
    })
        .notNull()
        .default('started'),
    error: text('error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
})

export type SetupRunRow = typeof setupRun.$inferSelect
export type SetupRunStepRow = typeof setupRunStep.$inferSelect
export type SetupRunOperationRow = typeof setupRunOperation.$inferSelect
