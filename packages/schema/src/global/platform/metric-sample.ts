import {
    bigserial,
    doublePrecision,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { services } from '../project/deployment'

/** Where a sample was measured. The writer owns this vocabulary. */
export type MetricSource = 'docker' | 'system' | 'service'

/** How to read `value`: a point-in-time level or a running total. */
export type MetricKind = 'gauge' | 'counter'

/**
 * Platform telemetry: raw metric samples and the rollup buckets built from them.
 *
 * ── WHY THE SERIES KEY IS WRITTEN, NOT DERIVED ─────────────────────────────
 * `seriesKey` is a stable hash of `(source, service, metric, labels)` computed
 * by the writer, which is the only place that knows how the label map was
 * canonicalized. The table never parses `labels` to build or compare a key: two
 * writers that serialize the same labels in a different order would otherwise
 * split one series into two, and every read that groups by key would disagree
 * with every read that groups by label.
 *
 * ── WHY SAMPLES AND ROLLUPS ARE TWO TABLES ────────────────────────────────
 * Raw samples are the short-retention facts: the collector writes them at its
 * scrape interval and a retention sweep deletes them. A rollup is a bucket
 * recomputed from those samples and REPLACED, never incremented, so a late
 * sample, a restart or a backfill cannot double-count. Rollups live longer than
 * the raw window, which is why the history screen can still answer past it.
 *
 * ── WHAT A COUNTER SAMPLE HOLDS ───────────────────────────────────────────
 * A `gauge` sample is a level at `observedAt`. A `counter` sample is the
 * increase over the previous sample (the writer converts the cumulative reading
 * before insert, as `metering_samples` does), so `sumValue` on a rollup is the
 * bucket's total rather than a sum of cumulative totals.
 *
 * ── AN EMPTY RANGE IS UNKNOWN ─────────────────────────────────────────────
 * A query that finds no sample or bucket must report "no data". A synthesized
 * zero is indistinguishable from a measured zero and would page on a metric
 * nobody collected.
 *
 * These rows are platform infrastructure, not tenant rows: they carry no
 * `organization_id`. `serviceId` cascades with its service, because a sample
 * that names a deleted service can never be read again.
 *
 * The id is a `bigserial`: samples arrive in write order at high volume, and an
 * insertion-order integer is the cheapest key the table can have.
 *
 * `metricIngestState` is the sampler's own heartbeat, NOT a metric. A stale
 * `lastSuccessAt` means the sampler is DOWN, which a chart must not confuse with
 * "no data for this series". The lease makes at most one BFF replica collect.
 */
export const metricSamples = pgTable(
    'metric_samples',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        /** Stable hash of (source, service, metric, labels), computed by the writer. */
        seriesKey: text('series_key').notNull(),
        /** Which collector measured it: the Docker engine, the host or a service. */
        source: text('source').$type<MetricSource>().notNull(),
        /** Null for host/platform series that belong to no service. */
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'cascade',
        }),
        /** The metric key the writer uses (`cpu.percent`, `mem.bytes`, …). */
        metric: text('metric').notNull(),
        /** A level or a running total; see {@link MetricKind}. */
        kind: text('kind').$type<MetricKind>().notNull(),
        /** The reading at `observedAt`, in the metric's own unit. */
        value: doublePrecision('value').notNull(),
        /** Label bag the series key was built from; never parsed by a query. */
        labels: jsonb('labels')
            .$type<Record<string, string>>()
            .notNull()
            .default({}),
        /** When the value was measured, not when the row was written. */
        observedAt: timestamp('observed_at', {
            withTimezone: true,
        }).notNull(),
        createdAt: timestamp('created_at', {
            withTimezone: true,
        })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // A replayed scrape is a no-op rather than a duplicate point.
        uniqueIndex('metric_samples_series_observed_uniq').on(
            table.seriesKey,
            table.observedAt
        ),
        // The history read: one metric across a time window.
        index('metric_samples_metric_observed_idx').on(
            table.metric,
            table.observedAt
        ),
        // The service page: one service's recent series in time order.
        index('metric_samples_service_observed_idx').on(
            table.serviceId,
            table.observedAt
        ),
        // Retention: the oldest rows are the ones deleted.
        index('metric_samples_observed_idx').on(table.observedAt),
    ]
)

/**
 * The downsampled form of `metricSamples`: one row per series and bucket.
 *
 * `labels` is repeated from the sample so a chart can name a series without
 * joining back to the raw window it has already been pruned from. `bucketStart`
 * is stored as the instant the bucket opens; `bucketSeconds` is the width, so a
 * reader never has to infer it from two rows.
 */
export const metricRollups = pgTable(
    'metric_rollups',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        /** The same writer-computed key the raw samples carry. */
        seriesKey: text('series_key').notNull(),
        source: text('source').$type<MetricSource>().notNull(),
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'cascade',
        }),
        metric: text('metric').notNull(),
        kind: text('kind').$type<MetricKind>().notNull(),
        /** Bucket width in seconds (`60`, `300`, `3600`, …). */
        bucketSeconds: integer('bucket_seconds').notNull(),
        /** The inclusive start of `[bucketStart, bucketStart + bucketSeconds)`. */
        bucketStart: timestamp('bucket_start', {
            withTimezone: true,
        }).notNull(),
        minValue: doublePrecision('min_value').notNull(),
        maxValue: doublePrecision('max_value').notNull(),
        avgValue: doublePrecision('avg_value').notNull(),
        /** Sum of the bucket's samples; the total for an increment counter. */
        sumValue: doublePrecision('sum_value').notNull(),
        /** Samples folded into the bucket; never 0 for a real bucket. */
        samples: integer('samples').notNull(),
        labels: jsonb('labels')
            .$type<Record<string, string>>()
            .notNull()
            .default({}),
    },
    (table) => [
        // A recomputed bucket replaces the old one instead of adding a second.
        uniqueIndex('metric_rollups_series_bucket_uniq').on(
            table.seriesKey,
            table.bucketSeconds,
            table.bucketStart
        ),
        // The history read at one resolution, across services.
        index('metric_rollups_metric_bucket_idx').on(
            table.metric,
            table.bucketSeconds,
            table.bucketStart
        ),
        // Retention: the oldest buckets are the ones deleted.
        index('metric_rollups_bucket_idx').on(table.bucketStart),
    ]
)

/**
 * The metric sampler's heartbeat and lease — exactly one row, id `default`.
 *
 * This row is a PROCESS heartbeat, not a metric: it describes the collector,
 * never the workload. A stale `lastSuccessAt` means the sampler is DOWN, which
 * a chart must not render as "no data for this series" — the difference between
 * a quiet system and a dead collector is exactly what operators need to see.
 *
 * `lastFinishedAt` records the last tick whatever its outcome; only
 * `lastSuccessAt` proves work happened. `lastError` is kept until a success
 * clears it.
 *
 * The lease makes at most one BFF replica collect: a replica writes
 * `leaseOwner`/`leaseExpiresAt` and samples only while it still holds an
 * unexpired lease, so a second replica waits instead of writing a duplicate
 * scrape. When the holder dies the lease expires and the next tick takes over.
 *
 * The migration inserts the singleton, so the first tick finds a row to update.
 */
export const metricIngestState = pgTable('metric_ingest_state', {
    /** The singleton key; the migration inserts `default`. */
    id: text('id').primaryKey().default('default'),
    lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
    lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }),
    /** Last tick that completed without an error; the only freshness proof. */
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    lastError: text('last_error'),
    /** Containers the last tick read from the engine. */
    sampledContainers: integer('sampled_containers').notNull().default(0),
    /** Samples the last tick wrote; 0 with a live heartbeat is a real answer. */
    writtenSamples: integer('written_samples').notNull().default(0),
    /** The replica that holds (or last held) the lease. */
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', {
        withTimezone: true,
    })
        .defaultNow()
        .notNull(),
})
