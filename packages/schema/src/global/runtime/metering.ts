import {
    bigserial,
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
