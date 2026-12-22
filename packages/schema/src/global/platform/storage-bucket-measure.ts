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
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * Measure-all run ledger and the singleton lease that serialises sweeps.
 *
 * A sweep writes its run row before visiting any bucket and finishes it with
 * the real outcome: `succeeded` (no failures), `partial` (some buckets failed
 * after at least one succeeded) or `failed` (no bucket succeeded). Per-bucket
 * failure reasons are stored in `failed` and are bounded, credential-free
 * sentences. The lease table has one row (`id = 'global'`), so a conditional
 * upsert is the atomic lock: a live lease refuses a second sweep with a typed
 * conflict, while an expired lease can be taken over.
 */
export type StorageBucketMeasureFailure = {
    readonly bucketId: string
    readonly reason: string
}

export type StorageBucketMeasureTrigger = 'manual' | 'scheduled'
export type StorageBucketMeasureRunStatus =
    'running' | 'succeeded' | 'partial' | 'failed'

export const storageBucketMeasureRuns = pgTable(
    'storage_bucket_measure_runs',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        trigger: text('trigger')
            .$type<StorageBucketMeasureTrigger>()
            .notNull()
            .default('manual'),
        status: text('status')
            .$type<StorageBucketMeasureRunStatus>()
            .notNull()
            .default('running'),
        measured: integer('measured').notNull().default(0),
        failed: jsonb('failed')
            .$type<StorageBucketMeasureFailure[]>()
            .notNull()
            .default([]),
        truncated: boolean('truncated').notNull().default(false),
        error: text('error'),
        actorId: text('actor_id'),
        startedAt: timestamp('started_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
        finishedAt: timestamp('finished_at', { withTimezone: true }),
    },
    (table) => [
        index('storage_bucket_measure_runs_started_idx').on(
            table.startedAt.desc()
        ),
        index('storage_bucket_measure_runs_status_started_idx').on(
            table.status,
            table.startedAt.desc()
        ),
        check(
            'storage_bucket_measure_runs_trigger_check',
            sql`${table.trigger} IN ('manual', 'scheduled')`
        ),
        check(
            'storage_bucket_measure_runs_status_check',
            sql`${table.status} IN ('running', 'succeeded', 'partial', 'failed')`
        ),
        check(
            'storage_bucket_measure_runs_measured_check',
            sql`${table.measured} >= 0`
        ),
        check(
            'storage_bucket_measure_runs_failed_array_check',
            sql`jsonb_typeof(${table.failed}) = 'array'`
        ),
        check(
            'storage_bucket_measure_runs_outcome_check',
            sql`((${table.status} = 'running' AND ${table.finishedAt} IS NULL) OR (${table.status} IN ('succeeded', 'partial', 'failed') AND ${table.finishedAt} IS NOT NULL))`
        ),
    ]
)

export const storageBucketMeasureState = pgTable(
    'storage_bucket_measure_state',
    {
        id: text('id').primaryKey().default('global'),
        leaseOwner: text('lease_owner'),
        leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        check(
            'storage_bucket_measure_state_singleton_check',
            sql`${table.id} = 'global'`
        ),
        check(
            'storage_bucket_measure_state_lease_check',
            sql`(${table.leaseOwner} IS NULL) = (${table.leaseExpiresAt} IS NULL)`
        ),
    ]
)

export type StorageBucketMeasureRunRow =
    typeof storageBucketMeasureRuns.$inferSelect
export type StorageBucketMeasureRunInsert =
    typeof storageBucketMeasureRuns.$inferInsert
export type StorageBucketMeasureStateRow =
    typeof storageBucketMeasureState.$inferSelect
