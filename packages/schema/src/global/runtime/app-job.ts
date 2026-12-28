import { sql } from 'drizzle-orm'
import {
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { services } from '../project/deployment'

/**
 * Durable app job queue (SDK-26): one-shot jobs a deployed workload enqueues
 * through the runtime socket. A job row is the durable record before any
 * container starts, so a restart leaves a queued/running row the TTL reaper or
 * the boot sweep settles instead of a silently forgotten job.
 */
export const appJobStatusEnum = pgEnum('app_job_status', [
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'expired',
])

export const appJobs = pgTable(
    'app_jobs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        /** Tenant project copied from the service at enqueue; null when unknown. */
        projectId: uuid('project_id'),
        /** Deployment the enqueue came from; history survives a redeploy. */
        deploymentId: uuid('deployment_id'),
        status: appJobStatusEnum('status').default('queued').notNull(),
        /** Bounded one-shot shell command run in the service's image. */
        command: text('command').notNull(),
        /** Bounded JSON object passed to the job; never echoed with env/secrets. */
        payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
        /** Bounded outcome (exitCode/containerId/durationMs); no captured output. */
        result: jsonb('result').$type<unknown>(),
        error: text('error'),
        /** Caller-supplied dedupe key, unique per service when present. */
        idempotencyKey: text('idempotency_key'),
        attempt: integer('attempt').default(1).notNull(),
        maxAttempts: integer('max_attempts').default(1).notNull(),
        timeoutSeconds: integer('timeout_seconds').notNull(),
        ttlSeconds: integer('ttl_seconds').notNull(),
        startedAt: timestamp('started_at', { withTimezone: true }),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
        /** A queued/running row past this instant is settled `expired`. */
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('app_jobs_service_created_idx').on(
            table.serviceId,
            table.createdAt
        ),
        index('app_jobs_status_idx').on(table.status),
        index('app_jobs_status_expires_idx').on(table.status, table.expiresAt),
        uniqueIndex('app_jobs_service_idempotency_uidx')
            .on(table.serviceId, table.idempotencyKey)
            .where(sql`${table.idempotencyKey} is not null`),
    ]
)

export type AppJobRow = typeof appJobs.$inferSelect
export type NewAppJobRow = typeof appJobs.$inferInsert
