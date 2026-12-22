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
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * H09 F1: persisted multi-region failover execution and game-day drills.
 *
 * An execution row is the ledger entry for one attempted failover (live or
 * simulation/drill). It carries the plan, per-step preflight result, checkpoint,
 * row version and idempotency key, and is scoped by the tenant organization id
 * derived from the request context. A partial unique index on `scope_key` keeps
 * at most one active (`pending`/`running`) execution per tenant/environment.
 *
 * Steps are persisted checkpoints keyed by `(execution_id, step_key)`. Preflight
 * checks, execution steps and reverse-order compensation steps are all rows in
 * this table so a resumed execution can skip already-completed steps and a
 * rollback can be audited step by step.
 *
 * Drills always carry `simulation = true` and link the drill mode execution that
 * produced their checklist/results. No row here stores credentials or tokens.
 */

export type FailoverExecutionMode = 'live' | 'drill'
export type FailoverExecutionStatus =
    | 'pending'
    | 'running'
    | 'succeeded'
    | 'partial'
    | 'failed'
    | 'rolled_back'
    | 'rollback_failed'
    | 'refused'
export type FailoverPreflightStatus = 'pending' | 'passed' | 'refused'
export type FailoverStepKind = 'preflight' | 'execution' | 'compensation'
export type FailoverStepStatus =
    | 'pending'
    | 'running'
    | 'passed'
    | 'failed'
    | 'blocked'
    | 'simulated'
    | 'succeeded'
    | 'skipped'
    | 'compensated'
    | 'compensation_failed'
export type FailoverDrillStatus =
    'planned' | 'running' | 'completed' | 'blocked' | 'failed'
export type FailoverOperation =
    'create' | 'start' | 'resume' | 'rollback' | 'drill_create' | 'drill_run'

export const fleetFailoverExecutions = pgTable(
    'fleet_failover_executions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        /** `organization_id || '|' || COALESCE(environment_id::text, '')`. */
        scopeKey: text('scope_key').notNull(),
        environmentId: uuid('environment_id'),
        projectId: uuid('project_id'),
        fromRegion: text('from_region').notNull(),
        toRegion: text('to_region').notNull(),
        mode: text('mode').$type<FailoverExecutionMode>().notNull(),
        status: text('status').$type<FailoverExecutionStatus>().notNull(),
        simulation: boolean('simulation').default(false).notNull(),
        idempotencyKey: text('idempotency_key').notNull(),
        plan: jsonb('plan')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        preflight: jsonb('preflight')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        preflightStatus: text('preflight_status')
            .$type<FailoverPreflightStatus>()
            .notNull()
            .default('pending'),
        refusalCode: text('refusal_code'),
        refusalDependency: text('refusal_dependency'),
        refusalManualPath: text('refusal_manual_path'),
        refusalReason: text('refusal_reason'),
        checkpoint: jsonb('checkpoint')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        rowVersion: integer('row_version').default(1).notNull(),
        createdBy: text('created_by').notNull(),
        updatedBy: text('updated_by').notNull(),
        startedAt: timestamp('started_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('fleet_failover_executions_active_scope_uidx')
            .on(table.scopeKey)
            .where(sql`${table.status} IN ('pending', 'running')`),
        uniqueIndex('fleet_failover_executions_org_idempotency_uidx').on(
            table.organizationId,
            table.idempotencyKey
        ),
        index('fleet_failover_executions_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        index('fleet_failover_executions_org_env_status_idx').on(
            table.organizationId,
            table.environmentId,
            table.status
        ),
        check(
            'fleet_failover_executions_scope_key_check',
            sql`${table.scopeKey} = ${table.organizationId} || '|' || COALESCE(${table.environmentId}::text, '')`
        ),
        check(
            'fleet_failover_executions_mode_check',
            sql`${table.mode} IN ('live', 'drill')`
        ),
        check(
            'fleet_failover_executions_status_check',
            sql`${table.status} IN ('pending', 'running', 'succeeded', 'partial', 'failed', 'rolled_back', 'rollback_failed', 'refused')`
        ),
        check(
            'fleet_failover_executions_preflight_status_check',
            sql`${table.preflightStatus} IN ('pending', 'passed', 'refused')`
        ),
        check(
            'fleet_failover_executions_simulation_check',
            sql`(${table.mode} = 'drill' AND ${table.simulation} = true) OR (${table.mode} = 'live' AND ${table.simulation} = false)`
        ),
        check(
            'fleet_failover_executions_regions_check',
            sql`char_length(${table.fromRegion}) >= 1 AND char_length(${table.toRegion}) >= 1 AND ${table.fromRegion} <> ${table.toRegion}`
        ),
        check(
            'fleet_failover_executions_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
        check(
            'fleet_failover_executions_idempotency_key_check',
            sql`char_length(${table.idempotencyKey}) >= 1 AND char_length(${table.idempotencyKey}) <= 200`
        ),
    ]
)

export const fleetFailoverExecutionSteps = pgTable(
    'fleet_failover_execution_steps',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        executionId: uuid('execution_id')
            .notNull()
            .references(() => fleetFailoverExecutions.id, {
                onDelete: 'cascade',
            }),
        stepKey: text('step_key').notNull(),
        kind: text('kind').$type<FailoverStepKind>().notNull(),
        sequence: integer('sequence').default(0).notNull(),
        status: text('status').$type<FailoverStepStatus>().notNull(),
        dependency: text('dependency'),
        idempotencyKey: text('idempotency_key').notNull(),
        attempts: integer('attempts').default(0).notNull(),
        simulation: boolean('simulation').default(false).notNull(),
        detail: text('detail').default('').notNull(),
        output: jsonb('output')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        refusalCode: text('refusal_code'),
        refusalDependency: text('refusal_dependency'),
        refusalManualPath: text('refusal_manual_path'),
        refusalReason: text('refusal_reason'),
        startedAt: timestamp('started_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('fleet_failover_execution_steps_execution_step_uidx').on(
            table.executionId,
            table.stepKey
        ),
        index('fleet_failover_execution_steps_execution_seq_idx').on(
            table.executionId,
            table.sequence
        ),
        check(
            'fleet_failover_execution_steps_kind_check',
            sql`${table.kind} IN ('preflight', 'execution', 'compensation')`
        ),
        check(
            'fleet_failover_execution_steps_status_check',
            sql`${table.status} IN ('pending', 'running', 'passed', 'failed', 'blocked', 'simulated', 'succeeded', 'skipped', 'compensated', 'compensation_failed')`
        ),
        check(
            'fleet_failover_execution_steps_sequence_check',
            sql`${table.sequence} >= 0`
        ),
        check(
            'fleet_failover_execution_steps_attempts_check',
            sql`${table.attempts} >= 0`
        ),
        check(
            'fleet_failover_execution_steps_idempotency_key_check',
            sql`char_length(${table.idempotencyKey}) >= 1 AND char_length(${table.idempotencyKey}) <= 400`
        ),
        check(
            'fleet_failover_execution_steps_detail_check',
            sql`char_length(${table.detail}) <= 4000`
        ),
    ]
)

export const fleetGameDayDrills = pgTable(
    'fleet_game_day_drills',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        environmentId: uuid('environment_id'),
        projectId: uuid('project_id'),
        scenario: text('scenario').notNull(),
        simulation: boolean('simulation').default(true).notNull(),
        fromRegion: text('from_region').notNull(),
        toRegion: text('to_region').notNull(),
        status: text('status')
            .$type<FailoverDrillStatus>()
            .notNull()
            .default('planned'),
        checklist: jsonb('checklist').$type<string[]>().notNull().default([]),
        notes: text('notes').default('').notNull(),
        results: jsonb('results')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        idempotencyKey: text('idempotency_key').notNull(),
        createdBy: text('created_by').notNull(),
        executionId: uuid('execution_id').references(
            () => fleetFailoverExecutions.id,
            { onDelete: 'set null' }
        ),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('fleet_game_day_drills_org_idempotency_uidx').on(
            table.organizationId,
            table.idempotencyKey
        ),
        index('fleet_game_day_drills_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        check(
            'fleet_game_day_drills_simulation_check',
            sql`${table.simulation} = true`
        ),
        check(
            'fleet_game_day_drills_status_check',
            sql`${table.status} IN ('planned', 'running', 'completed', 'blocked', 'failed')`
        ),
        check(
            'fleet_game_day_drills_regions_check',
            sql`char_length(${table.fromRegion}) >= 1 AND char_length(${table.toRegion}) >= 1 AND ${table.fromRegion} <> ${table.toRegion}`
        ),
        check(
            'fleet_game_day_drills_scenario_check',
            sql`char_length(${table.scenario}) >= 1 AND char_length(${table.scenario}) <= 500`
        ),
        check(
            'fleet_game_day_drills_notes_check',
            sql`char_length(${table.notes}) <= 4000`
        ),
        check(
            'fleet_game_day_drills_checklist_check',
            sql`jsonb_typeof(${table.checklist}) = 'array'`
        ),
        check(
            'fleet_game_day_drills_results_check',
            sql`jsonb_typeof(${table.results}) = 'object' AND pg_column_size(${table.results}) <= 32768`
        ),
        check(
            'fleet_game_day_drills_idempotency_key_check',
            sql`char_length(${table.idempotencyKey}) >= 1 AND char_length(${table.idempotencyKey}) <= 200`
        ),
    ]
)

export const fleetFailoverIdempotencyKeys = pgTable(
    'fleet_failover_idempotency_keys',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        operation: text('operation').$type<FailoverOperation>().notNull(),
        idempotencyKey: text('idempotency_key').notNull(),
        requestHash: text('request_hash').notNull(),
        executionId: uuid('execution_id').references(
            () => fleetFailoverExecutions.id,
            { onDelete: 'set null' }
        ),
        drillId: uuid('drill_id').references(() => fleetGameDayDrills.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex(
            'fleet_failover_idempotency_keys_org_operation_key_uidx'
        ).on(table.organizationId, table.operation, table.idempotencyKey),
        index('fleet_failover_idempotency_keys_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        check(
            'fleet_failover_idempotency_keys_operation_check',
            sql`${table.operation} IN ('create', 'start', 'resume', 'rollback', 'drill_create', 'drill_run')`
        ),
        check(
            'fleet_failover_idempotency_keys_key_check',
            sql`char_length(${table.idempotencyKey}) >= 1 AND char_length(${table.idempotencyKey}) <= 200`
        ),
        check(
            'fleet_failover_idempotency_keys_request_hash_check',
            sql`${table.requestHash} ~ '^[0-9a-f]{64}$'`
        ),
    ]
)

export const fleetFailoverAuditEvents = pgTable(
    'fleet_failover_audit_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        executionId: uuid('execution_id').references(
            () => fleetFailoverExecutions.id,
            { onDelete: 'set null' }
        ),
        drillId: uuid('drill_id').references(() => fleetGameDayDrills.id, {
            onDelete: 'set null',
        }),
        actorId: text('actor_id').notNull(),
        action: text('action').notNull(),
        detail: jsonb('detail')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('fleet_failover_audit_events_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        index('fleet_failover_audit_events_execution_created_idx').on(
            table.executionId,
            table.createdAt.desc()
        ),
        check(
            'fleet_failover_audit_events_actor_check',
            sql`char_length(${table.actorId}) >= 1 AND char_length(${table.actorId}) <= 200`
        ),
        check(
            'fleet_failover_audit_events_action_check',
            sql`char_length(${table.action}) >= 1 AND char_length(${table.action}) <= 120`
        ),
        check(
            'fleet_failover_audit_events_detail_check',
            sql`jsonb_typeof(${table.detail}) = 'object' AND pg_column_size(${table.detail}) <= 4096`
        ),
    ]
)

export type FleetFailoverExecutionRow =
    typeof fleetFailoverExecutions.$inferSelect
export type NewFleetFailoverExecutionRow =
    typeof fleetFailoverExecutions.$inferInsert
export type FleetFailoverExecutionStepRow =
    typeof fleetFailoverExecutionSteps.$inferSelect
export type NewFleetFailoverExecutionStepRow =
    typeof fleetFailoverExecutionSteps.$inferInsert
export type FleetGameDayDrillRow = typeof fleetGameDayDrills.$inferSelect
export type NewFleetGameDayDrillRow = typeof fleetGameDayDrills.$inferInsert
export type FleetFailoverIdempotencyRow =
    typeof fleetFailoverIdempotencyKeys.$inferSelect
export type NewFleetFailoverIdempotencyRow =
    typeof fleetFailoverIdempotencyKeys.$inferInsert
export type FleetFailoverAuditEventRow =
    typeof fleetFailoverAuditEvents.$inferSelect
export type NewFleetFailoverAuditEventRow =
    typeof fleetFailoverAuditEvents.$inferInsert
