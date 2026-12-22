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

export const SCHEDULE_EXTERNAL_EXECUTOR_PROVIDERS = [
    'kubernetes',
    'nomad',
] as const
export type ScheduleExternalExecutorProvider =
    (typeof SCHEDULE_EXTERNAL_EXECUTOR_PROVIDERS)[number]

export const SCHEDULE_EXTERNAL_RESOURCE_STATUSES = [
    'pending',
    'provisioned',
    'active',
    'suspended',
    'failed',
    'deleted',
    'unknown',
] as const
export type ScheduleExternalResourceStatus =
    (typeof SCHEDULE_EXTERNAL_RESOURCE_STATUSES)[number]

export const SCHEDULE_EXECUTOR_OPERATIONS = [
    'create',
    'update',
    'suspend',
    'resume',
    'trigger',
    'sync',
    'delete',
] as const
export type ScheduleExecutorOperationAction =
    (typeof SCHEDULE_EXECUTOR_OPERATIONS)[number]

export const SCHEDULE_EXECUTOR_OPERATION_STATUSES = [
    'running',
    'succeeded',
    'failed',
    'refused',
] as const
export type ScheduleExecutorOperationStatus =
    (typeof SCHEDULE_EXECUTOR_OPERATION_STATUSES)[number]

/**
 * Persisted mapping between a service schedule and the external scheduled
 * resource that now owns its clock: a Kubernetes batch/v1 CronJob or a Nomad
 * periodic batch job. Scope columns (organization/project/service) are stamped
 * from the verified schedule owner and enforced by checks and unique indexes.
 * No credential, kubeconfig, token or environment variable is ever stored here.
 */
export const scheduleExternalResources = pgTable(
    'schedule_external_resources',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        scheduleId: uuid('schedule_id').notNull(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').notNull(),
        serviceId: uuid('service_id').notNull(),
        provider: text('provider')
            .$type<ScheduleExternalExecutorProvider>()
            .notNull(),
        /** Empty for Nomad's env-configured cluster; required for Kubernetes. */
        clusterId: text('cluster_id').default('').notNull(),
        namespace: text('namespace').default('').notNull(),
        externalUid: text('external_uid'),
        externalName: text('external_name'),
        jobName: text('job_name').notNull(),
        datacenter: text('datacenter').default('').notNull(),
        status: text('status')
            .$type<ScheduleExternalResourceStatus>()
            .default('pending')
            .notNull(),
        specHash: text('spec_hash').notNull(),
        lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
        lastError: text('last_error'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        idempotencyKey: text('idempotency_key'),
        rowVersion: integer('row_version').default(1).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('schedule_external_resources_schedule_provider_uidx').on(
            table.scheduleId,
            table.provider
        ),
        uniqueIndex('schedule_external_resources_external_name_uidx').on(
            table.provider,
            table.clusterId,
            table.namespace,
            table.jobName
        ),
        index('schedule_external_resources_org_project_service_idx').on(
            table.organizationId,
            table.projectId,
            table.serviceId
        ),
        index('schedule_external_resources_status_synced_idx').on(
            table.status,
            table.lastSyncedAt
        ),
        check(
            'schedule_external_resources_provider_check',
            sql`${table.provider} IN ('kubernetes', 'nomad')`
        ),
        check(
            'schedule_external_resources_status_check',
            sql`${table.status} IN ('pending', 'provisioned', 'active', 'suspended', 'failed', 'deleted', 'unknown')`
        ),
        check(
            'schedule_external_resources_row_version_check',
            sql`${table.rowVersion} >= 1`
        ),
        check(
            'schedule_external_resources_spec_hash_check',
            sql`${table.specHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'schedule_external_resources_job_name_check',
            sql`char_length(${table.jobName}) BETWEEN 1 AND 128`
        ),
        check(
            'schedule_external_resources_kubernetes_placement_check',
            sql`${table.provider} <> 'kubernetes' OR (${table.clusterId} <> '' AND ${table.namespace} <> '')`
        ),
        check(
            'schedule_external_resources_nomad_placement_check',
            sql`${table.provider} <> 'nomad' OR (${table.clusterId} = '' AND ${table.datacenter} <> '' AND ${table.namespace} <> '')`
        ),
    ]
)

/**
 * Durable operation ledger and audit trail for schedule executor mutations.
 * One row per (schedule, operation, idempotency key): a retry with the same
 * request fingerprint returns the stored outcome without calling Kubernetes or
 * Nomad again; a different fingerprint is refused. `detail` is redacted
 * whitelist metadata, never credentials or environment values.
 */
export const scheduleExecutorOperations = pgTable(
    'schedule_executor_operations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        scheduleId: uuid('schedule_id').notNull(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').notNull(),
        serviceId: uuid('service_id').notNull(),
        provider: text('provider')
            .$type<ScheduleExternalExecutorProvider>()
            .notNull(),
        operation: text('operation')
            .$type<ScheduleExecutorOperationAction>()
            .notNull(),
        idempotencyKey: text('idempotency_key').notNull(),
        requestHash: text('request_hash').notNull(),
        status: text('status')
            .$type<ScheduleExecutorOperationStatus>()
            .default('running')
            .notNull(),
        externalUid: text('external_uid'),
        externalName: text('external_name'),
        error: text('error'),
        refusalCode: text('refusal_code'),
        dependency: text('dependency'),
        manualPath: text('manual_path'),
        detail: jsonb('detail').$type<Record<string, unknown>>(),
        actorId: text('actor_id').notNull(),
        startedAt: timestamp('started_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('schedule_executor_operations_idempotency_uidx').on(
            table.scheduleId,
            table.operation,
            table.idempotencyKey
        ),
        index('schedule_executor_operations_schedule_started_idx').on(
            table.scheduleId,
            table.startedAt.desc()
        ),
        index('schedule_executor_operations_org_status_idx').on(
            table.organizationId,
            table.status
        ),
        check(
            'schedule_executor_operations_provider_check',
            sql`${table.provider} IN ('kubernetes', 'nomad')`
        ),
        check(
            'schedule_executor_operations_operation_check',
            sql`${table.operation} IN ('create', 'update', 'suspend', 'resume', 'trigger', 'sync', 'delete')`
        ),
        check(
            'schedule_executor_operations_status_check',
            sql`${table.status} IN ('running', 'succeeded', 'failed', 'refused')`
        ),
        check(
            'schedule_executor_operations_request_hash_check',
            sql`${table.requestHash} ~ '^[0-9a-f]{64}$'`
        ),
        check(
            'schedule_executor_operations_idempotency_key_check',
            sql`char_length(${table.idempotencyKey}) BETWEEN 1 AND 200`
        ),
        check(
            'schedule_executor_operations_detail_check',
            sql`${table.detail} IS NULL OR jsonb_typeof(${table.detail}) = 'object'`
        ),
    ]
)

export type ScheduleExternalResourceRow =
    typeof scheduleExternalResources.$inferSelect
export type NewScheduleExternalResourceRow =
    typeof scheduleExternalResources.$inferInsert
export type ScheduleExecutorOperationRow =
    typeof scheduleExecutorOperations.$inferSelect
export type NewScheduleExecutorOperationRow =
    typeof scheduleExecutorOperations.$inferInsert
