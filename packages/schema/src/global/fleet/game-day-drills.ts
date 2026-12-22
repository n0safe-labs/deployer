import { sql } from 'drizzle-orm'
import {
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
 * I06 F4: safe-fault game day drills.
 *
 * A drill is a persisted, tenant-scoped run of a bounded reversible fault plan:
 * preconditions are checked against injected facts, faults are injected one by
 * one, observed, and then reverted/verified in reverse order. Every transition
 * is appended to the drill timeline and audit ledger so a report can be built
 * from persisted rows only. Refusals and failures name their dependency and
 * manual runbook path; a drill is never reported as completed when a revert or
 * verification failed.
 */

export type SafeFaultDrillStatus =
    | 'planned'
    | 'running'
    | 'observing'
    | 'reverting'
    | 'completed'
    | 'aborted'
    | 'failed'
    | 'revert_failed'
    | 'blocked'

export type SafeFaultKind =
    'stop_replica' | 'kill_pg_task' | 'drop_wireguard' | 'block_api_door'

export type SafeFaultInjectionStatus =
    'planned' | 'injected' | 'reverted' | 'revert_failed' | 'failed'

export type SafeFaultPlanItemRow = {
    readonly kind: SafeFaultKind
    readonly target: Record<string, unknown>
}

export const fleetSafeFaultDrills = pgTable(
    'fleet_safe_fault_drills',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        scenario: text('scenario').notNull(),
        status: text('status')
            .$type<SafeFaultDrillStatus>()
            .default('planned')
            .notNull(),
        blastCap: integer('blast_cap').notNull(),
        observationMs: integer('observation_ms').notNull(),
        maxBackupAgeMs: integer('max_backup_age_ms').notNull(),
        faultPlan: jsonb('fault_plan')
            .$type<readonly SafeFaultPlanItemRow[]>()
            .notNull()
            .default([]),
        preconditions: jsonb('preconditions')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        abortRequestedAt: timestamp('abort_requested_at', {
            withTimezone: true,
        }),
        startedAt: timestamp('started_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        metrics: jsonb('metrics').$type<Record<string, unknown>>(),
        rtoReport: jsonb('rto_report').$type<Record<string, unknown>>(),
        refusalCode: text('refusal_code'),
        refusalDependency: text('refusal_dependency'),
        refusalManualPath: text('refusal_manual_path'),
        refusalReason: text('refusal_reason'),
        failureCode: text('failure_code'),
        failureReason: text('failure_reason'),
        rowVersion: integer('row_version').default(1).notNull(),
        createdBy: text('created_by').notNull(),
        updatedBy: text('updated_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('fleet_safe_fault_drills_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        index('fleet_safe_fault_drills_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        check(
            'fleet_safe_fault_drills_status_check',
            sql`${table.status} IN ('planned', 'running', 'observing', 'reverting', 'completed', 'aborted', 'failed', 'revert_failed', 'blocked')`
        ),
        check(
            'fleet_safe_fault_drills_scenario_check',
            sql`char_length(${table.scenario}) >= 1 AND char_length(${table.scenario}) <= 500`
        ),
        check(
            'fleet_safe_fault_drills_blast_cap_check',
            sql`${table.blastCap} >= 1`
        ),
        check(
            'fleet_safe_fault_drills_observation_ms_check',
            sql`${table.observationMs} >= 0`
        ),
        check(
            'fleet_safe_fault_drills_max_backup_age_ms_check',
            sql`${table.maxBackupAgeMs} >= 0`
        ),
        check(
            'fleet_safe_fault_drills_fault_plan_check',
            sql`jsonb_typeof(${table.faultPlan}) = 'array'`
        ),
        check(
            'fleet_safe_fault_drills_preconditions_check',
            sql`jsonb_typeof(${table.preconditions}) = 'object'`
        ),
        check(
            'fleet_safe_fault_drills_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
    ]
)

export const fleetSafeFaultInjections = pgTable(
    'fleet_safe_fault_injections',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        drillId: uuid('drill_id')
            .notNull()
            .references(() => fleetSafeFaultDrills.id, {
                onDelete: 'cascade',
            }),
        sequence: integer('sequence').notNull(),
        faultKind: text('fault_kind').$type<SafeFaultKind>().notNull(),
        target: jsonb('target')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        status: text('status')
            .$type<SafeFaultInjectionStatus>()
            .default('planned')
            .notNull(),
        injectedAt: timestamp('injected_at', { withTimezone: true }),
        revertedAt: timestamp('reverted_at', { withTimezone: true }),
        detail: jsonb('detail').$type<Record<string, unknown>>(),
    },
    (table) => [
        uniqueIndex('fleet_safe_fault_injections_drill_sequence_uidx').on(
            table.drillId,
            table.sequence
        ),
        check(
            'fleet_safe_fault_injections_fault_kind_check',
            sql`${table.faultKind} IN ('stop_replica', 'kill_pg_task', 'drop_wireguard', 'block_api_door')`
        ),
        check(
            'fleet_safe_fault_injections_status_check',
            sql`${table.status} IN ('planned', 'injected', 'reverted', 'revert_failed', 'failed')`
        ),
        check(
            'fleet_safe_fault_injections_sequence_check',
            sql`${table.sequence} >= 0`
        ),
        check(
            'fleet_safe_fault_injections_target_check',
            sql`jsonb_typeof(${table.target}) = 'object'`
        ),
    ]
)

export const fleetSafeFaultTimeline = pgTable(
    'fleet_safe_fault_timeline',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        drillId: uuid('drill_id')
            .notNull()
            .references(() => fleetSafeFaultDrills.id, {
                onDelete: 'cascade',
            }),
        sequence: integer('sequence').notNull(),
        at: timestamp('at', { withTimezone: true }).notNull(),
        kind: text('kind').notNull(),
        faultId: uuid('fault_id'),
        detail: jsonb('detail').$type<Record<string, unknown>>(),
    },
    (table) => [
        uniqueIndex('fleet_safe_fault_timeline_drill_sequence_uidx').on(
            table.drillId,
            table.sequence
        ),
        check(
            'fleet_safe_fault_timeline_sequence_check',
            sql`${table.sequence} >= 0`
        ),
        check(
            'fleet_safe_fault_timeline_kind_check',
            sql`char_length(${table.kind}) >= 1 AND char_length(${table.kind}) <= 120`
        ),
        check(
            'fleet_safe_fault_timeline_detail_check',
            sql`${table.detail} IS NULL OR jsonb_typeof(${table.detail}) = 'object'`
        ),
    ]
)

export const fleetSafeFaultAuditEvents = pgTable(
    'fleet_safe_fault_audit_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        drillId: uuid('drill_id').references(() => fleetSafeFaultDrills.id, {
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
        index('fleet_safe_fault_audit_events_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        index('fleet_safe_fault_audit_events_drill_created_idx').on(
            table.drillId,
            table.createdAt.desc()
        ),
        check(
            'fleet_safe_fault_audit_events_actor_check',
            sql`char_length(${table.actorId}) >= 1 AND char_length(${table.actorId}) <= 200`
        ),
        check(
            'fleet_safe_fault_audit_events_action_check',
            sql`char_length(${table.action}) >= 1 AND char_length(${table.action}) <= 120`
        ),
        check(
            'fleet_safe_fault_audit_events_detail_check',
            sql`jsonb_typeof(${table.detail}) = 'object' AND pg_column_size(${table.detail}) <= 4096`
        ),
    ]
)

export type FleetSafeFaultDrillRow = typeof fleetSafeFaultDrills.$inferSelect
export type NewFleetSafeFaultDrillRow = typeof fleetSafeFaultDrills.$inferInsert
export type FleetSafeFaultInjectionRow =
    typeof fleetSafeFaultInjections.$inferSelect
export type NewFleetSafeFaultInjectionRow =
    typeof fleetSafeFaultInjections.$inferInsert
export type FleetSafeFaultTimelineRow =
    typeof fleetSafeFaultTimeline.$inferSelect
export type NewFleetSafeFaultTimelineRow =
    typeof fleetSafeFaultTimeline.$inferInsert
export type FleetSafeFaultAuditEventRow =
    typeof fleetSafeFaultAuditEvents.$inferSelect
export type NewFleetSafeFaultAuditEventRow =
    typeof fleetSafeFaultAuditEvents.$inferInsert
