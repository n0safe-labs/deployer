import { sql } from 'drizzle-orm'
import {
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
    check,
} from 'drizzle-orm/pg-core'

/**
 * I05 F3: actual-state drift detection and auto-reconcile.
 *
 * Three fleet-owned tables:
 * - `fleet_drift_policies` — per organization + environment policy
 *   (`alert`/`reconcile`/`ignore`), cooldown, pause lease and optimistic row
 *   version. The unique scope key is `organization_id || '|' || environment`.
 * - `fleet_drift_reports` — one persisted scan result per organization +
 *   environment, with counts, the pure report JSON, refusal fields and scan
 *   trigger (`manual`/`scheduled`).
 * - `fleet_drift_actions` — the ledger of what the scan did per drifted
 *   service (`triggered`, `refused`, `alerted`, `ignored`, `skipped_paused`,
 *   `skipped_cooldown`) including the triggered deployment id or the refused
 *   dependency/manual path.
 *
 * The tables carry no credentials or secrets: labels and image references are
 * public deployment metadata.
 */

export type DriftPolicyMode = 'alert' | 'reconcile' | 'ignore'
export type DriftScanTrigger = 'manual' | 'scheduled'
export type DriftReportStatus =
    'clean' | 'drifted' | 'reconciled' | 'partial' | 'refused' | 'ignored'
export type DriftActionOutcome =
    | 'triggered'
    | 'refused'
    | 'alerted'
    | 'ignored'
    | 'skipped_paused'
    | 'skipped_cooldown'
export type DriftType =
    | 'deployment_id_mismatch'
    | 'image_ref_mismatch'
    | 'both_mismatch'
    | 'never_deployed'
    | 'failed'
export type DriftActionSeverity = 'minor' | 'major'

export const fleetDriftPolicies = pgTable(
    'fleet_drift_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        environment: text('environment').notNull(),
        environmentId: uuid('environment_id'),
        /** `organization_id || '|' || environment`. */
        scopeKey: text('scope_key').notNull(),
        mode: text('mode').$type<DriftPolicyMode>().notNull().default('alert'),
        cooldownSeconds: integer('cooldown_seconds').notNull().default(300),
        pausedUntil: timestamp('paused_until', { withTimezone: true }),
        pauseLeaseOwner: text('pause_lease_owner'),
        pauseReason: text('pause_reason'),
        cooldownUntil: timestamp('cooldown_until', { withTimezone: true }),
        rowVersion: integer('row_version').notNull().default(1),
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
        uniqueIndex('fleet_drift_policies_scope_key_uidx').on(table.scopeKey),
        uniqueIndex('fleet_drift_policies_org_env_uidx').on(
            table.organizationId,
            table.environment
        ),
        index('fleet_drift_policies_org_updated_idx').on(
            table.organizationId,
            table.updatedAt.desc()
        ),
        check(
            'fleet_drift_policies_scope_key_check',
            sql`${table.scopeKey} = ${table.organizationId} || '|' || ${table.environment}`
        ),
        check(
            'fleet_drift_policies_mode_check',
            sql`${table.mode} IN ('alert', 'reconcile', 'ignore')`
        ),
        check(
            'fleet_drift_policies_cooldown_check',
            sql`${table.cooldownSeconds} >= 0 AND ${table.cooldownSeconds} <= 86400`
        ),
        check(
            'fleet_drift_policies_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
        check(
            'fleet_drift_policies_environment_check',
            sql`char_length(${table.environment}) >= 1 AND char_length(${table.environment}) <= 120`
        ),
        check(
            'fleet_drift_policies_actor_check',
            sql`char_length(${table.createdBy}) >= 1 AND char_length(${table.createdBy}) <= 200 AND char_length(${table.updatedBy}) >= 1 AND char_length(${table.updatedBy}) <= 200`
        ),
        check(
            'fleet_drift_policies_pause_check',
            sql`(${table.pauseLeaseOwner} IS NULL OR (char_length(${table.pauseLeaseOwner}) >= 1 AND char_length(${table.pauseLeaseOwner}) <= 200)) AND (${table.pauseReason} IS NULL OR char_length(${table.pauseReason}) <= 500)`
        ),
    ]
)

export const fleetDriftReports = pgTable(
    'fleet_drift_reports',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        environment: text('environment').notNull(),
        environmentId: uuid('environment_id'),
        projectId: uuid('project_id'),
        /** `organization_id || '|' || environment`. */
        scopeKey: text('scope_key').notNull(),
        mode: text('mode').$type<DriftPolicyMode>().notNull(),
        trigger: text('trigger').$type<DriftScanTrigger>().notNull(),
        status: text('status').$type<DriftReportStatus>().notNull(),
        totalServices: integer('total_services').notNull().default(0),
        driftedCount: integer('drifted_count').notNull().default(0),
        cleanCount: integer('clean_count').notNull().default(0),
        reconciledCount: integer('reconciled_count').notNull().default(0),
        refusedCount: integer('refused_count').notNull().default(0),
        report: jsonb('report')
            .$type<Record<string, unknown>>()
            .notNull()
            .default({}),
        refusalCode: text('refusal_code'),
        refusalDependency: text('refusal_dependency'),
        refusalManualPath: text('refusal_manual_path'),
        refusalReason: text('refusal_reason'),
        createdBy: text('created_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('fleet_drift_reports_org_env_created_idx').on(
            table.organizationId,
            table.environment,
            table.createdAt.desc()
        ),
        index('fleet_drift_reports_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        index('fleet_drift_reports_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        check(
            'fleet_drift_reports_scope_key_check',
            sql`${table.scopeKey} = ${table.organizationId} || '|' || ${table.environment}`
        ),
        check(
            'fleet_drift_reports_mode_check',
            sql`${table.mode} IN ('alert', 'reconcile', 'ignore')`
        ),
        check(
            'fleet_drift_reports_trigger_check',
            sql`${table.trigger} IN ('manual', 'scheduled')`
        ),
        check(
            'fleet_drift_reports_status_check',
            sql`${table.status} IN ('clean', 'drifted', 'reconciled', 'partial', 'refused', 'ignored')`
        ),
        check(
            'fleet_drift_reports_counts_check',
            sql`${table.totalServices} >= 0 AND ${table.driftedCount} >= 0 AND ${table.cleanCount} >= 0 AND ${table.reconciledCount} >= 0 AND ${table.refusedCount} >= 0`
        ),
        check(
            'fleet_drift_reports_report_check',
            sql`jsonb_typeof(${table.report}) = 'object' AND pg_column_size(${table.report}) <= 131072`
        ),
        check(
            'fleet_drift_reports_environment_check',
            sql`char_length(${table.environment}) >= 1 AND char_length(${table.environment}) <= 120`
        ),
        check(
            'fleet_drift_reports_actor_check',
            sql`char_length(${table.createdBy}) >= 1 AND char_length(${table.createdBy}) <= 200`
        ),
        check(
            'fleet_drift_reports_refusal_check',
            sql`(${table.refusalCode} IS NULL OR char_length(${table.refusalCode}) <= 120) AND (${table.refusalDependency} IS NULL OR char_length(${table.refusalDependency}) <= 120) AND (${table.refusalReason} IS NULL OR char_length(${table.refusalReason}) <= 2000)`
        ),
    ]
)

export const fleetDriftActions = pgTable(
    'fleet_drift_actions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        reportId: uuid('report_id')
            .notNull()
            .references(() => fleetDriftReports.id, { onDelete: 'cascade' }),
        environment: text('environment').notNull(),
        serviceId: uuid('service_id').notNull(),
        projectId: uuid('project_id'),
        expectedDeploymentId: uuid('expected_deployment_id'),
        expectedImageRef: text('expected_image_ref'),
        actualDeploymentId: text('actual_deployment_id'),
        actualImageRef: text('actual_image_ref'),
        driftType: text('drift_type').$type<DriftType>().notNull(),
        severity: text('severity').$type<DriftActionSeverity>().notNull(),
        outcome: text('outcome').$type<DriftActionOutcome>().notNull(),
        triggeredDeploymentId: uuid('triggered_deployment_id'),
        refusalCode: text('refusal_code'),
        refusalDependency: text('refusal_dependency'),
        refusalManualPath: text('refusal_manual_path'),
        refusalReason: text('refusal_reason'),
        detail: text('detail').notNull().default(''),
        createdBy: text('created_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('fleet_drift_actions_report_service_uidx').on(
            table.reportId,
            table.serviceId
        ),
        index('fleet_drift_actions_report_created_idx').on(
            table.reportId,
            table.createdAt
        ),
        index('fleet_drift_actions_org_created_idx').on(
            table.organizationId,
            table.createdAt.desc()
        ),
        index('fleet_drift_actions_org_service_idx').on(
            table.organizationId,
            table.serviceId,
            table.createdAt.desc()
        ),
        check(
            'fleet_drift_actions_drift_type_check',
            sql`${table.driftType} IN ('deployment_id_mismatch', 'image_ref_mismatch', 'both_mismatch', 'never_deployed', 'failed')`
        ),
        check(
            'fleet_drift_actions_severity_check',
            sql`${table.severity} IN ('minor', 'major')`
        ),
        check(
            'fleet_drift_actions_outcome_check',
            sql`${table.outcome} IN ('triggered', 'refused', 'alerted', 'ignored', 'skipped_paused', 'skipped_cooldown')`
        ),
        check(
            'fleet_drift_actions_detail_check',
            sql`char_length(${table.detail}) <= 2000`
        ),
        check(
            'fleet_drift_actions_refusal_check',
            sql`(${table.refusalCode} IS NULL OR char_length(${table.refusalCode}) <= 120) AND (${table.refusalDependency} IS NULL OR char_length(${table.refusalDependency}) <= 120) AND (${table.refusalReason} IS NULL OR char_length(${table.refusalReason}) <= 2000)`
        ),
        check(
            'fleet_drift_actions_actor_check',
            sql`char_length(${table.createdBy}) >= 1 AND char_length(${table.createdBy}) <= 200`
        ),
    ]
)

export type FleetDriftPolicyRow = typeof fleetDriftPolicies.$inferSelect
export type NewFleetDriftPolicyRow = typeof fleetDriftPolicies.$inferInsert
export type FleetDriftReportRow = typeof fleetDriftReports.$inferSelect
export type NewFleetDriftReportRow = typeof fleetDriftReports.$inferInsert
export type FleetDriftActionRow = typeof fleetDriftActions.$inferSelect
export type NewFleetDriftActionRow = typeof fleetDriftActions.$inferInsert
