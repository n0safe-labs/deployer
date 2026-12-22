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
 * H02 F5: runtime-app auto-probe history and per-deployment threshold state.
 *
 * Runs are idempotent per (deployment_id, slot_key): a repeated tick in the
 * same slot replays the existing row instead of creating duplicate history.
 * State rows hold the per-target compare-and-set lease plus the consecutive
 * failure/success counters and persisted thresholds. No secret values or probe
 * output/body text are stored here.
 */

export type RuntimeAppHealthProbeTargetKind = 'deployment' | 'app'
export type RuntimeAppHealthProbeKind = 'node-admin' | 'http'
export type RuntimeAppHealthProbeStatus = 'healthy' | 'unhealthy' | 'unknown'
export type RuntimeAppHealthProbeTransition = 'first' | 'changed' | 'unchanged'
export type RuntimeAppHealthProbeReportStatus =
    'not_configured' | 'reported' | 'failed' | 'refused'
export type RuntimeAppHealthNotificationStatus =
    'not_configured' | 'sent' | 'failed' | 'refused'

export const runtimeAppHealthProbeRuns = pgTable(
    'runtime_app_health_probe_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        environment: text('environment'),
        nodeId: text('node_id'),
        targetKind: text('target_kind')
            .$type<RuntimeAppHealthProbeTargetKind>()
            .notNull(),
        probeKind: text('probe_kind')
            .$type<RuntimeAppHealthProbeKind>()
            .notNull(),
        status: text('status').$type<RuntimeAppHealthProbeStatus>().notNull(),
        previousStatus:
            text('previous_status').$type<RuntimeAppHealthProbeStatus>(),
        transition: text('transition')
            .$type<RuntimeAppHealthProbeTransition>()
            .notNull(),
        reason: text('reason'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        durationMs: integer('duration_ms').default(0).notNull(),
        checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
        slotKey: text('slot_key').notNull(),
        reportStatus: text('report_status')
            .$type<RuntimeAppHealthProbeReportStatus>()
            .default('not_configured')
            .notNull(),
        reportError: text('report_error'),
        notificationStatus: text('notification_status')
            .$type<RuntimeAppHealthNotificationStatus>()
            .default('not_configured')
            .notNull(),
        notificationError: text('notification_error'),
        details: jsonb('details')
            .$type<Record<string, unknown>>()
            .default(sql`'{}'::jsonb`)
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_health_probe_runs_deployment_slot_uidx').on(
            table.deploymentId,
            table.slotKey
        ),
        index('runtime_app_health_probe_runs_org_deployment_checked_idx').on(
            table.organizationId,
            table.deploymentId,
            table.checkedAt.desc()
        ),
        index('runtime_app_health_probe_runs_deployment_checked_idx').on(
            table.deploymentId,
            table.checkedAt.desc()
        ),
        index('runtime_app_health_probe_runs_status_checked_idx').on(
            table.status,
            table.checkedAt
        ),
        check(
            'runtime_app_health_probe_runs_target_kind_check',
            sql`${table.targetKind} IN ('deployment', 'app')`
        ),
        check(
            'runtime_app_health_probe_runs_probe_kind_check',
            sql`${table.probeKind} IN ('node-admin', 'http')`
        ),
        check(
            'runtime_app_health_probe_runs_status_check',
            sql`${table.status} IN ('healthy', 'unhealthy', 'unknown')`
        ),
        check(
            'runtime_app_health_probe_runs_previous_status_check',
            sql`${table.previousStatus} IS NULL OR ${table.previousStatus} IN ('healthy', 'unhealthy', 'unknown')`
        ),
        check(
            'runtime_app_health_probe_runs_transition_check',
            sql`${table.transition} IN ('first', 'changed', 'unchanged')`
        ),
        check(
            'runtime_app_health_probe_runs_duration_check',
            sql`${table.durationMs} >= 0`
        ),
        check(
            'runtime_app_health_probe_runs_report_status_check',
            sql`${table.reportStatus} IN ('not_configured', 'reported', 'failed', 'refused')`
        ),
        check(
            'runtime_app_health_probe_runs_notification_status_check',
            sql`${table.notificationStatus} IN ('not_configured', 'sent', 'failed', 'refused')`
        ),
        check(
            'runtime_app_health_probe_runs_details_check',
            sql`jsonb_typeof(${table.details}) = 'object'`
        ),
    ]
)

export const runtimeAppHealthProbeState = pgTable(
    'runtime_app_health_probe_state',
    {
        deploymentId: text('deployment_id').primaryKey().notNull(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        serviceId: uuid('service_id').notNull(),
        environment: text('environment'),
        nodeId: text('node_id'),
        targetKind: text('target_kind')
            .$type<RuntimeAppHealthProbeTargetKind>()
            .notNull(),
        status: text('status')
            .$type<RuntimeAppHealthProbeStatus>()
            .default('unknown')
            .notNull(),
        consecutiveFailures: integer('consecutive_failures')
            .default(0)
            .notNull(),
        consecutiveSuccesses: integer('consecutive_successes')
            .default(0)
            .notNull(),
        failureThreshold: integer('failure_threshold').default(3).notNull(),
        recoveryThreshold: integer('recovery_threshold').default(2).notNull(),
        lastProbeRunId: uuid('last_probe_run_id'),
        lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
        lastTransitionAt: timestamp('last_transition_at', {
            withTimezone: true,
        }),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        revision: integer('revision').default(1).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_app_health_probe_state_lease_expires_idx').on(
            table.leaseExpiresAt
        ),
        index('runtime_app_health_probe_state_org_deployment_idx').on(
            table.organizationId,
            table.deploymentId
        ),
        check(
            'runtime_app_health_probe_state_target_kind_check',
            sql`${table.targetKind} IN ('deployment', 'app')`
        ),
        check(
            'runtime_app_health_probe_state_status_check',
            sql`${table.status} IN ('healthy', 'unhealthy', 'unknown')`
        ),
        check(
            'runtime_app_health_probe_state_counts_check',
            sql`${table.consecutiveFailures} >= 0 AND ${table.consecutiveSuccesses} >= 0`
        ),
        check(
            'runtime_app_health_probe_state_thresholds_check',
            sql`${table.failureThreshold} >= 1 AND ${table.recoveryThreshold} >= 1`
        ),
        check(
            'runtime_app_health_probe_state_lease_check',
            sql`(${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL) OR (${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL)`
        ),
        check(
            'runtime_app_health_probe_state_revision_check',
            sql`${table.revision} >= 1`
        ),
    ]
)

export type RuntimeAppHealthProbeRunRow =
    typeof runtimeAppHealthProbeRuns.$inferSelect
export type RuntimeAppHealthProbeRunInsert =
    typeof runtimeAppHealthProbeRuns.$inferInsert
export type RuntimeAppHealthProbeStateRow =
    typeof runtimeAppHealthProbeState.$inferSelect
export type RuntimeAppHealthProbeStateInsert =
    typeof runtimeAppHealthProbeState.$inferInsert
