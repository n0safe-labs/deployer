import { sql } from 'drizzle-orm'
import {
    bigint,
    bigserial,
    check,
    index,
    integer,
    numeric,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * Resource metering: one sampled contribution per service/environment, and the
 * hourly/daily buckets built from it.
 *
 * ── WHY SAMPLES AND ROLLUPS ARE TWO TABLES ─────────────────────────────────
 * A rollup may be rebuilt (a late tick, a restart, an operator backfill). If the
 * collector ADDED to a bucket, a rebuild would double-count. The sample rows are
 * the immutable facts; a bucket is recomputed from them and REPLACED, so the same
 * window always produces the same bucket. The unique index on
 * `(service_id, environment, node_id, sampled_at)` makes a replayed tick a
 * no-op while letting two nodes meter the same service independently.
 *
 * ── WHAT A SAMPLE HOLDS ────────────────────────────────────────────────────
 * Increments, not readings: `cpu_core_seconds` is the CPU time consumed since the
 * previous sample, `memory_byte_seconds` is the working set integrated over the
 * interval, and the network/block columns are counter deltas. A sampling gap
 * therefore contributes the true delta on the next successful tick instead of
 * inventing an average for the missing interval.
 *
 * ── RETENTION ──────────────────────────────────────────────────────────────
 * Samples and hourly rollups are kept for 7 days; daily rollups for 90. The
 * collector's maintenance pass writes the daily bucket before deleting the
 * samples it was built from, so downsampling never loses a day.
 */

/**
 * A byte-second counter. The COLUMN NAME is explicit: the migration and the
 * physical table use snake_case, and Drizzle otherwise derives the column from
 * the property key (`memoryByteSeconds`), so every read/write targets a column
 * that does not exist.
 */
const byteSeconds = (name: string) =>
    numeric(name, { precision: 30, scale: 0, mode: 'number' })

export const meteringSamples = pgTable(
    'metering_samples',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        /** When this contribution was observed. The unique key makes replays idempotent. */
        sampledAt: timestamp('sampled_at', { withTimezone: true }).notNull(),
        projectId: uuid('project_id').notNull(),
        serviceId: uuid('service_id').notNull(),
        /** The deployment environment slug (`production`, `preview`, …). */
        environment: text('environment').notNull(),
        /** Which node's engine saw it; null when the collector has no node identity. */
        nodeId: text('node_id'),
        /** CPU nanoseconds consumed / 1e9, summed over the service's containers. */
        cpuCoreSeconds: numeric('cpu_core_seconds', {
            precision: 24,
            scale: 6,
            mode: 'number',
        })
            .notNull()
            .default(0),
        /** Working-set bytes integrated over the interval. */
        memoryByteSeconds: byteSeconds('memory_byte_seconds')
            .notNull()
            .default(0),
        networkRxBytes: byteSeconds('network_rx_bytes').notNull().default(0),
        networkTxBytes: byteSeconds('network_tx_bytes').notNull().default(0),
        blockReadBytes: byteSeconds('block_read_bytes').notNull().default(0),
        blockWriteBytes: byteSeconds('block_write_bytes').notNull().default(0),
        /** Containers of this service/environment running at the sample. */
        runningReplicas: integer('running_replicas').notNull().default(0),
        /** The host filesystem's used/total bytes, when the engine host reports them. */
        hostDiskUsedBytes: byteSeconds('host_disk_used_bytes'),
        hostDiskTotalBytes: byteSeconds('host_disk_total_bytes'),
        /** Labelled volume bytes, when the engine reports `UsageData.Size`. */
        storageBytes: byteSeconds('storage_bytes'),
        /** Where the numbers came from; a future source can be told apart. */
        source: text('source').notNull().default('docker'),
    },
    (table) => [
        uniqueIndex('metering_samples_service_env_node_sampled_uniq').on(
            table.serviceId,
            table.environment,
            table.nodeId,
            table.sampledAt
        ),
        index('metering_samples_project_sampled_idx').on(
            table.projectId,
            table.sampledAt
        ),
        index('metering_samples_sampled_idx').on(table.sampledAt),
    ]
)

export const meteringRollups = pgTable(
    'metering_rollups',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        /** `hour` or `day`; the bucket width the row aggregates. */
        resolution: text('resolution').notNull(),
        bucketStart: timestamp('bucket_start', {
            withTimezone: true,
        }).notNull(),
        bucketEnd: timestamp('bucket_end', { withTimezone: true }).notNull(),
        projectId: uuid('project_id').notNull(),
        serviceId: uuid('service_id').notNull(),
        environment: text('environment').notNull(),
        cpuCoreSeconds: numeric('cpu_core_seconds', {
            precision: 24,
            scale: 6,
            mode: 'number',
        })
            .notNull()
            .default(0),
        memoryByteSeconds: byteSeconds('memory_byte_seconds')
            .notNull()
            .default(0),
        networkRxBytes: byteSeconds('network_rx_bytes').notNull().default(0),
        networkTxBytes: byteSeconds('network_tx_bytes').notNull().default(0),
        blockReadBytes: byteSeconds('block_read_bytes').notNull().default(0),
        blockWriteBytes: byteSeconds('block_write_bytes').notNull().default(0),
        /** Highest replica count observed in the bucket. */
        runningReplicasMax: integer('running_replicas_max')
            .notNull()
            .default(0),
        /** Samples folded into this bucket; 0 marks a bucket with no source. */
        sampleCount: integer('sample_count').notNull().default(0),
        /** Largest measured storage value in the bucket; null when unmeasured. */
        storageBytesMax: byteSeconds('storage_bytes_max'),
        hostDiskUsedBytesMax: byteSeconds('host_disk_used_bytes_max'),
        hostDiskTotalBytesMax: byteSeconds('host_disk_total_bytes_max'),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('metering_rollups_bucket_uniq').on(
            table.resolution,
            table.serviceId,
            table.environment,
            table.bucketStart
        ),
        index('metering_rollups_project_resolution_bucket_idx').on(
            table.projectId,
            table.resolution,
            table.bucketStart
        ),
        index('metering_rollups_bucket_idx').on(
            table.resolution,
            table.bucketStart
        ),
    ]
)

/**
 * Per-service runtime usage samples (`G02`).
 *
 * One row is one deduplicated sample keyed by `sample_key`, so a replayed
 * collector tick upserts instead of double-counting. All counters are
 * non-negative by CHECK.
 */
export const runtimeUsageSamples = pgTable(
    'runtime_usage_samples',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        sampleKey: text('sample_key').notNull(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id'),
        serviceId: uuid('service_id').notNull(),
        deploymentId: text('deployment_id').notNull(),
        environment: text('environment').notNull(),
        nodeId: text('node_id'),
        bucketStart: timestamp('bucket_start', {
            withTimezone: true,
        }).notNull(),
        procedure: text('procedure').notNull().default(''),
        requests: integer('requests').notNull().default(0),
        mutations: integer('mutations').notNull().default(0),
        streamOpens: integer('stream_opens').notNull().default(0),
        rateLimitRefusals: integer('rate_limit_refusals').notNull().default(0),
        bytesIn: bigint('bytes_in', { mode: 'number' }).notNull().default(0),
        bytesOut: bigint('bytes_out', { mode: 'number' }).notNull().default(0),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('runtime_usage_samples_sample_key_uidx').on(
            table.sampleKey
        ),
        index('runtime_usage_samples_org_bucket_idx').on(
            table.organizationId,
            table.bucketStart.desc()
        ),
        index('runtime_usage_samples_service_deployment_bucket_idx').on(
            table.serviceId,
            table.deploymentId,
            table.bucketStart.desc()
        ),
        index('runtime_usage_samples_deployment_bucket_idx').on(
            table.deploymentId,
            table.bucketStart.desc()
        ),
        check(
            'runtime_usage_samples_requests_check',
            sql`${table.requests} >= 0`
        ),
        check(
            'runtime_usage_samples_mutations_check',
            sql`${table.mutations} >= 0`
        ),
        check(
            'runtime_usage_samples_stream_opens_check',
            sql`${table.streamOpens} >= 0`
        ),
        check(
            'runtime_usage_samples_rate_limit_refusals_check',
            sql`${table.rateLimitRefusals} >= 0`
        ),
        check(
            'runtime_usage_samples_bytes_in_check',
            sql`${table.bytesIn} >= 0`
        ),
        check(
            'runtime_usage_samples_bytes_out_check',
            sql`${table.bytesOut} >= 0`
        ),
    ]
)

export type RuntimeUsageSampleRow = typeof runtimeUsageSamples.$inferSelect
export type NewRuntimeUsageSampleRow = typeof runtimeUsageSamples.$inferInsert
