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
 * G04: runtime-app schedules and schedule run history.
 */

export type RuntimeAppScheduleKind = 'cron' | 'interval'
export type RuntimeAppScheduleOverlap = 'skip' | 'allow' | 'replace'
export type RuntimeAppSchedulePlacement = 'docker' | 'kubernetes' | 'nomad'
export type RuntimeAppScheduleRunTrigger = 'manual' | 'schedule'
export type RuntimeAppScheduleRunActorType = 'workload' | 'scheduler'
export type RuntimeAppScheduleRunStatus =
    'enqueued' | 'succeeded' | 'failed' | 'skipped'
export type RuntimeAppScheduleExternalProvider = 'kubernetes' | 'nomad'
export type RuntimeAppScheduleExternalStatus =
    | 'pending'
    | 'provisioned'
    | 'active'
    | 'suspended'
    | 'failed'
    | 'deleted'
    | 'unknown'

export const runtimeAppSchedules = pgTable(
    'runtime_app_schedules',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        name: text('name').notNull(),
        description: text('description'),
        kind: text('kind').$type<RuntimeAppScheduleKind>().notNull(),
        expression: text('expression').notNull(),
        timezone: text('timezone'),
        overlap: text('overlap')
            .$type<RuntimeAppScheduleOverlap>()
            .default('skip')
            .notNull(),
        command: jsonb('command')
            .default(sql`'[]'::jsonb`)
            .notNull(),
        placement: text('placement')
            .$type<RuntimeAppSchedulePlacement>()
            .default('docker')
            .notNull(),
        enabled: boolean('enabled').default(true).notNull(),
        rowVersion: integer('row_version').default(1).notNull(),
        pausedAt: timestamp('paused_at', { withTimezone: true }),
        pausedBy: text('paused_by'),
        lastRunAt: timestamp('last_run_at', { withTimezone: true }),
        nextRunAt: timestamp('next_run_at', { withTimezone: true }),
        runCount: integer('run_count').default(0).notNull(),
        dispatchLeaseOwner: text('dispatch_lease_owner'),
        dispatchLeaseExpiresAt: timestamp('dispatch_lease_expires_at', {
            withTimezone: true,
        }),
        externalClusterId: text('external_cluster_id').default('').notNull(),
        externalNamespace: text('external_namespace').default('').notNull(),
        externalDatacenter: text('external_datacenter').default('').notNull(),
        externalJobName: text('external_job_name').default('').notNull(),
        createdBy: text('created_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_schedules_workload_name_uidx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.name
        ),
        index('runtime_app_schedules_scope_enabled_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.enabled,
            table.nextRunAt
        ),
        index('runtime_app_schedules_due_idx').on(
            table.enabled,
            table.nextRunAt
        ),
        index('runtime_app_schedules_claim_idx')
            .on(table.enabled, table.nextRunAt, table.dispatchLeaseExpiresAt)
            .where(sql`${table.enabled} = true`),
        check(
            'runtime_app_schedules_kind_check',
            sql`${table.kind} IN ('cron', 'interval')`
        ),
        check(
            'runtime_app_schedules_overlap_check',
            sql`${table.overlap} IN ('skip', 'allow', 'replace')`
        ),
        check(
            'runtime_app_schedules_placement_check',
            sql`${table.placement} IN ('docker', 'kubernetes', 'nomad')`
        ),
        check(
            'runtime_app_schedules_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
        check(
            'runtime_app_schedules_name_check',
            sql`char_length(${table.name}) BETWEEN 1 AND 128`
        ),
        check(
            'runtime_app_schedules_expression_check',
            sql`char_length(${table.expression}) BETWEEN 1 AND 256`
        ),
        check(
            'runtime_app_schedules_dispatch_lease_owner_check',
            sql`${table.dispatchLeaseOwner} IS NULL OR char_length(${table.dispatchLeaseOwner}) BETWEEN 1 AND 128`
        ),
        check(
            'runtime_app_schedules_dispatch_lease_pair_check',
            sql`(${table.dispatchLeaseOwner} IS NULL) = (${table.dispatchLeaseExpiresAt} IS NULL)`
        ),
        check(
            'runtime_app_schedules_external_target_check',
            sql`char_length(${table.externalClusterId}) <= 128 AND char_length(${table.externalNamespace}) <= 128 AND char_length(${table.externalDatacenter}) <= 128 AND char_length(${table.externalJobName}) <= 128`
        ),
    ]
)

export const runtimeAppScheduleRuns = pgTable(
    'runtime_app_schedule_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        scheduleId: uuid('schedule_id').notNull(),
        organizationId: text('organization_id').notNull(),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        environment: text('environment'),
        trigger: text('trigger')
            .$type<RuntimeAppScheduleRunTrigger>()
            .notNull(),
        actorType: text('actor_type')
            .$type<RuntimeAppScheduleRunActorType>()
            .notNull(),
        actorId: text('actor_id'),
        status: text('status')
            .$type<RuntimeAppScheduleRunStatus>()
            .default('enqueued')
            .notNull(),
        jobId: uuid('job_id'),
        scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
        startedAt: timestamp('started_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        error: text('error'),
        externalProvider:
            text(
                'external_provider'
            ).$type<RuntimeAppScheduleExternalProvider>(),
        externalClusterId: text('external_cluster_id').default('').notNull(),
        externalNamespace: text('external_namespace').default('').notNull(),
        externalName: text('external_name'),
        externalUid: text('external_uid'),
        externalStatus:
            text('external_status').$type<RuntimeAppScheduleExternalStatus>(),
        specHash: text('spec_hash'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_app_schedule_runs_schedule_created_idx').on(
            table.scheduleId,
            table.createdAt.desc()
        ),
        index('runtime_app_schedule_runs_scope_created_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.createdAt.desc()
        ),
        index('runtime_app_schedule_runs_job_idx').on(table.jobId),
        uniqueIndex('runtime_app_schedule_runs_schedule_slot_uidx')
            .on(table.scheduleId, table.scheduledFor)
            .where(sql`${table.scheduledFor} IS NOT NULL`),
        uniqueIndex('runtime_app_schedule_runs_external_name_uidx')
            .on(
                table.externalProvider,
                table.externalClusterId,
                table.externalNamespace,
                table.externalName
            )
            .where(sql`${table.externalName} IS NOT NULL`),
        index('runtime_app_schedule_runs_external_status_idx').on(
            table.externalProvider,
            table.externalStatus,
            table.updatedAt
        ),
        check(
            'runtime_app_schedule_runs_trigger_check',
            sql`${table.trigger} IN ('manual', 'schedule')`
        ),
        check(
            'runtime_app_schedule_runs_actor_check',
            sql`${table.actorType} IN ('workload', 'scheduler')`
        ),
        check(
            'runtime_app_schedule_runs_status_check',
            sql`${table.status} IN ('enqueued', 'succeeded', 'failed', 'skipped')`
        ),
        check(
            'runtime_app_schedule_runs_external_provider_check',
            sql`${table.externalProvider} IS NULL OR ${table.externalProvider} IN ('kubernetes', 'nomad')`
        ),
        check(
            'runtime_app_schedule_runs_external_status_check',
            sql`${table.externalStatus} IS NULL OR ${table.externalStatus} IN ('pending', 'provisioned', 'active', 'suspended', 'failed', 'deleted', 'unknown')`
        ),
        check(
            'runtime_app_schedule_runs_spec_hash_check',
            sql`${table.specHash} IS NULL OR ${table.specHash} ~ '^[0-9a-f]{64}$'`
        ),
    ]
)

export type RuntimeAppScheduleRow = typeof runtimeAppSchedules.$inferSelect
export type RuntimeAppScheduleInsert = typeof runtimeAppSchedules.$inferInsert
export type RuntimeAppScheduleRunRow =
    typeof runtimeAppScheduleRuns.$inferSelect
export type RuntimeAppScheduleRunInsert =
    typeof runtimeAppScheduleRuns.$inferInsert
