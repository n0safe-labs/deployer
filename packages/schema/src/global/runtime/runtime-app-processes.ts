import { sql } from 'drizzle-orm'
import {
    bigint,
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
 * G04: runtime-app child processes and per-workload process policies.
 */

export type RuntimeAppProcessStatus =
    'starting' | 'running' | 'stopped' | 'failed'

export const runtimeAppProcesses = pgTable(
    'runtime_app_processes',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        nodeId: text('node_id').notNull(),
        name: text('name').notNull(),
        image: text('image').notNull(),
        imageDigest: text('image_digest').notNull(),
        command: jsonb('command').notNull(),
        spec: jsonb('spec').notNull(),
        ownershipLabels: jsonb('ownership_labels').notNull(),
        status: text('status')
            .$type<RuntimeAppProcessStatus>()
            .default('starting')
            .notNull(),
        containerId: text('container_id'),
        exitCode: integer('exit_code'),
        restartCount: integer('restart_count').default(0).notNull(),
        pidsLimit: integer('pids_limit').notNull(),
        memoryBytes: bigint('memory_bytes', { mode: 'number' }).notNull(),
        nanoCpus: bigint('nano_cpus', { mode: 'number' }).notNull(),
        diskBytes: bigint('disk_bytes', { mode: 'number' }).notNull(),
        logConfig: jsonb('log_config').notNull(),
        lastError: text('last_error'),
        stoppedAt: timestamp('stopped_at', { withTimezone: true }),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_processes_workload_name_uidx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.name
        ),
        index('runtime_app_processes_scope_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.status
        ),
        index('runtime_app_processes_status_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        index('runtime_app_processes_container_idx').on(table.containerId),
        check(
            'runtime_app_processes_status_check',
            sql`${table.status} IN ('starting', 'running', 'stopped', 'failed')`
        ),
        check(
            'runtime_app_processes_pids_limit_check',
            sql`${table.pidsLimit} > 0`
        ),
        check(
            'runtime_app_processes_memory_bytes_check',
            sql`${table.memoryBytes} > 0`
        ),
        check(
            'runtime_app_processes_nano_cpus_check',
            sql`${table.nanoCpus} > 0`
        ),
        check(
            'runtime_app_processes_disk_bytes_check',
            sql`${table.diskBytes} > 0`
        ),
        check(
            'runtime_app_processes_name_check',
            sql`char_length(${table.name}) BETWEEN 1 AND 128`
        ),
    ]
)

export const runtimeAppProcessPolicies = pgTable(
    'runtime_app_process_policies',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        maxChildren: integer('max_children').default(8).notNull(),
        createRateLimitPerMinute: integer('create_rate_limit_per_minute')
            .default(10)
            .notNull(),
        killSwitch: boolean('kill_switch').default(false).notNull(),
        execEnabled: boolean('exec_enabled').default(true).notNull(),
        execRequiresApproval: boolean('exec_requires_approval')
            .default(false)
            .notNull(),
        taskCommandAllowlist: jsonb('task_command_allowlist'),
        maxCpuNano: bigint('max_cpu_nano', { mode: 'number' })
            .default(1000000000)
            .notNull(),
        maxMemoryBytes: bigint('max_memory_bytes', { mode: 'number' })
            .default(536870912)
            .notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_app_process_policies_workload_uidx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.workloadId
        ),
        index('runtime_app_process_policies_scope_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId
        ),
        check(
            'runtime_app_process_policies_limits_check',
            sql`${table.maxChildren} > 0 AND ${table.createRateLimitPerMinute} > 0`
        ),
        check(
            'runtime_app_process_policies_capacity_check',
            sql`${table.maxCpuNano} > 0 AND ${table.maxMemoryBytes} > 0`
        ),
    ]
)

export type RuntimeAppProcessRow = typeof runtimeAppProcesses.$inferSelect
export type RuntimeAppProcessInsert = typeof runtimeAppProcesses.$inferInsert
export type RuntimeAppProcessPolicyRow =
    typeof runtimeAppProcessPolicies.$inferSelect
export type RuntimeAppProcessPolicyInsert =
    typeof runtimeAppProcessPolicies.$inferInsert
