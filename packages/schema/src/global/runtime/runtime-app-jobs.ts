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
 * G04: runtime jobs, job attempts and one-shot tasks.
 */

export type RuntimeJobStatus =
    'queued' | 'leased' | 'completed' | 'failed' | 'cancelled'
export type RuntimeJobAttemptStatus =
    'leased' | 'completed' | 'failed' | 'expired' | 'stale'
export type RuntimeAppTaskStatus =
    'pending' | 'running' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled'

export const runtimeJobs = pgTable(
    'runtime_jobs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        nodeId: text('node_id'),
        name: text('name').notNull(),
        payload: jsonb('payload')
            .default(sql`'{}'::jsonb`)
            .notNull(),
        idempotencyKey: text('idempotency_key'),
        status: text('status')
            .$type<RuntimeJobStatus>()
            .default('queued')
            .notNull(),
        attempts: integer('attempts').default(0).notNull(),
        maxAttempts: integer('max_attempts').default(3).notNull(),
        timeoutMs: integer('timeout_ms').default(30000).notNull(),
        ttlSeconds: integer('ttl_seconds').default(3600).notNull(),
        runAt: timestamp('run_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
        result: jsonb('result'),
        error: text('error'),
        cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_jobs_idempotency_uidx')
            .on(
                table.organizationId,
                table.serviceId,
                table.deploymentId,
                table.idempotencyKey
            )
            .where(sql`${table.idempotencyKey} IS NOT NULL`),
        index('runtime_jobs_scope_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.status
        ),
        index('runtime_jobs_claim_idx').on(
            table.status,
            table.runAt,
            table.leaseExpiresAt
        ),
        index('runtime_jobs_status_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        index('runtime_jobs_lease_idx').on(table.status, table.leaseExpiresAt),
        check(
            'runtime_jobs_status_check',
            sql`${table.status} IN ('queued', 'leased', 'completed', 'failed', 'cancelled')`
        ),
        check(
            'runtime_jobs_attempts_check',
            sql`${table.attempts} >= 0 AND ${table.maxAttempts} >= 1`
        ),
        check(
            'runtime_jobs_limits_check',
            sql`${table.timeoutMs} > 0 AND ${table.ttlSeconds} > 0`
        ),
        check(
            'runtime_jobs_name_check',
            sql`char_length(${table.name}) BETWEEN 1 AND 128`
        ),
    ]
)

export const runtimeJobAttempts = pgTable(
    'runtime_job_attempts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        jobId: uuid('job_id').notNull(),
        organizationId: text('organization_id').notNull(),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        attemptNumber: integer('attempt_number').notNull(),
        workerId: text('worker_id').notNull(),
        status: text('status')
            .$type<RuntimeJobAttemptStatus>()
            .default('leased')
            .notNull(),
        leasedAt: timestamp('leased_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
        leaseExpiresAt: timestamp('lease_expires_at', {
            withTimezone: true,
        }).notNull(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        result: jsonb('result'),
        error: text('error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_job_attempts_job_attempt_uidx').on(
            table.jobId,
            table.attemptNumber
        ),
        index('runtime_job_attempts_job_idx').on(
            table.jobId,
            table.attemptNumber.desc()
        ),
        index('runtime_job_attempts_worker_status_idx').on(
            table.workerId,
            table.status
        ),
        index('runtime_job_attempts_status_lease_idx').on(
            table.status,
            table.leaseExpiresAt
        ),
        check(
            'runtime_job_attempts_status_check',
            sql`${table.status} IN ('leased', 'completed', 'failed', 'expired', 'stale')`
        ),
        check(
            'runtime_job_attempts_number_check',
            sql`${table.attemptNumber} >= 1`
        ),
    ]
)

export const runtimeAppTasks = pgTable(
    'runtime_app_tasks',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        environmentId: uuid('environment_id'),
        environment: text('environment'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        workloadId: text('workload_id').notNull(),
        nodeId: text('node_id'),
        image: text('image').notNull(),
        imageDigest: text('image_digest'),
        command: jsonb('command').notNull(),
        commandDigest: text('command_digest').notNull(),
        status: text('status')
            .$type<RuntimeAppTaskStatus>()
            .default('pending')
            .notNull(),
        exitCode: integer('exit_code'),
        output: text('output'),
        outputTruncated: boolean('output_truncated').default(false).notNull(),
        timedOut: boolean('timed_out').default(false).notNull(),
        timeoutMs: integer('timeout_ms').notNull(),
        ttlSeconds: integer('ttl_seconds').notNull(),
        maxOutputBytes: integer('max_output_bytes').notNull(),
        containerId: text('container_id'),
        error: text('error'),
        startedAt: timestamp('started_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        expiresAt: timestamp('expires_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('runtime_app_tasks_scope_status_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.status
        ),
        index('runtime_app_tasks_scope_created_idx').on(
            table.organizationId,
            table.serviceId,
            table.deploymentId,
            table.createdAt.desc()
        ),
        index('runtime_app_tasks_status_expires_idx').on(
            table.status,
            table.expiresAt
        ),
        check(
            'runtime_app_tasks_status_check',
            sql`${table.status} IN ('pending', 'running', 'succeeded', 'failed', 'timed_out', 'cancelled')`
        ),
        check(
            'runtime_app_tasks_limits_check',
            sql`${table.timeoutMs} > 0 AND ${table.ttlSeconds} > 0 AND ${table.maxOutputBytes} > 0`
        ),
    ]
)

export type RuntimeJobRow = typeof runtimeJobs.$inferSelect
export type RuntimeJobInsert = typeof runtimeJobs.$inferInsert
export type RuntimeJobAttemptRow = typeof runtimeJobAttempts.$inferSelect
export type RuntimeJobAttemptInsert = typeof runtimeJobAttempts.$inferInsert
export type RuntimeAppTaskRow = typeof runtimeAppTasks.$inferSelect
export type RuntimeAppTaskInsert = typeof runtimeAppTasks.$inferInsert
