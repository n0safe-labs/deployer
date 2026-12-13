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

import type { DeploymentQueueJobType } from '@deployer/contracts-entities'

import { deployments } from './deployment'
import { deploymentQueueJobs } from './deployment-queue'

export const deploymentJobStatusEnum = pgEnum('deployment_job_status', [
    'queued',
    'claimed',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'expired',
])

/**
 * C02: the per-claim ATTEMPT LEDGER beside `deployment_queue_jobs`.
 *
 * The queue row answers "who holds this job now"; this table answers "which attempt
 * ran, under which lock token, and how did it end". Every claim opens one row, so a
 * retry or a reap-and-reclaim is a NEW row instead of an overwrite. A terminal row is
 * never updated: the ledger's terminal writes are guarded by status + lock token, and
 * a late worker gets a typed `DeploymentJobConflict` from the ledger service.
 */
export const deploymentJobs = pgTable(
    'deployment_jobs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        deploymentId: uuid('deployment_id')
            .notNull()
            .references(() => deployments.id, { onDelete: 'cascade' }),
        /** The queue row this attempt executed. Null after the queue row is pruned. */
        queueJobId: uuid('queue_job_id').references(
            () => deploymentQueueJobs.id,
            { onDelete: 'set null' }
        ),
        /** The queue job's idempotency key: a key can have many attempts. */
        idempotencyKey: text('idempotency_key').notNull(),
        /** One row per claim: `${idempotencyKey}:${attempt}:${lockToken}`. */
        attemptKey: text('attempt_key').notNull(),
        /** Copied from the queue job; a text column so a future queue type needs no new enum. */
        type: text('type').$type<DeploymentQueueJobType>().notNull(),
        status: deploymentJobStatusEnum('status').notNull().default('queued'),
        /** The worker that held this attempt. */
        leaseOwner: text('lease_owner'),
        lockToken: text('lock_token'),
        attempt: integer('attempt').notNull().default(1),
        maxAttempts: integer('max_attempts').notNull().default(5),
        availableAt: timestamp('available_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        startedAt: timestamp('started_at', { withTimezone: true }),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        /** Why the attempt ended: `succeeded`, `failed`, `cancelled`, `expired`. */
        outcome: text('outcome'),
        error: text('error'),
        metadata: jsonb('metadata').$type<Record<string, unknown>>(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        // The attempt history read: every attempt of one deployment, oldest first.
        index('deployment_jobs_deployment_created_idx').on(
            table.deploymentId,
            table.createdAt
        ),
        // What is claimable/held and when the lease lapses, mirroring the queue indexes.
        index('deployment_jobs_status_available_idx').on(
            table.status,
            table.availableAt
        ),
        index('deployment_jobs_status_lease_idx').on(
            table.status,
            table.leaseExpiresAt
        ),
        // A key can have many attempts; this serves "which attempts share a key".
        index('deployment_jobs_idempotency_key_idx').on(table.idempotencyKey),
        // Heartbeat/complete/cancel/expire address the attempt by its queue job.
        index('deployment_jobs_queue_job_idx').on(table.queueJobId),
        // One row per claim, ever. The writer composes the key from the unique lock token.
        uniqueIndex('deployment_jobs_attempt_key_uidx').on(table.attemptKey),
    ]
)

export type DeploymentJobRow = typeof deploymentJobs.$inferSelect
