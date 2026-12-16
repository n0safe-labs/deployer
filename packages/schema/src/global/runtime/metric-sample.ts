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

import { projects, services } from '../project/deployment'

import type { MetricKind, MetricSource } from '../platform/metric-sample'

/**
 * Per-service metric history (G09).
 *
 * `metric_samples` is the platform-wide sampler store and carries no tenant
 * organization. This table is the service-scoped projection the runtime
 * collector copies from it: every row is joined to the real service/project so
 * a read can be scoped by organization, project, environment and service.
 *
 * An empty range is UNKNOWN, never zero: a query that finds no sample or
 * rollup answers `status: 'no_data'`, not a synthesized 0.
 *
 * `expires_at` is the persisted retention marker the collector/pruner honours
 * beside the time window; both raw and rollup rows carry it.
 */
export const serviceMetricSamples = pgTable(
    'service_metric_samples',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        /** Environment label copied from the sample's labels when present. */
        environment: text('environment'),
        seriesKey: text('series_key').notNull(),
        source: text('source').$type<MetricSource>().notNull(),
        metric: text('metric').notNull(),
        kind: text('kind').$type<MetricKind>().notNull(),
        value: doublePrecision('value').notNull(),
        labels: jsonb('labels')
            .$type<Record<string, string>>()
            .notNull()
            .default({}),
        observedAt: timestamp('observed_at', {
            withTimezone: true,
        }).notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        receivedAt: timestamp('received_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('service_metric_samples_series_observed_uniq').on(
            table.seriesKey,
            table.observedAt
        ),
        index('service_metric_samples_scope_metric_observed_idx').on(
            table.organizationId,
            table.projectId,
            table.serviceId,
            table.metric,
            table.observedAt
        ),
        index('service_metric_samples_service_env_observed_idx').on(
            table.serviceId,
            table.environment,
            table.observedAt
        ),
        index('service_metric_samples_observed_idx').on(table.observedAt),
        index('service_metric_samples_expires_idx').on(table.expiresAt),
    ]
)

export const serviceMetricRollups = pgTable(
    'service_metric_rollups',
    {
        id: bigserial('id', { mode: 'number' }).primaryKey(),
        organizationId: text('organization_id').notNull(),
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        serviceId: uuid('service_id')
            .notNull()
            .references(() => services.id, { onDelete: 'cascade' }),
        environment: text('environment'),
        seriesKey: text('series_key').notNull(),
        source: text('source').$type<MetricSource>().notNull(),
        metric: text('metric').notNull(),
        kind: text('kind').$type<MetricKind>().notNull(),
        bucketSeconds: integer('bucket_seconds').notNull(),
        bucketStart: timestamp('bucket_start', {
            withTimezone: true,
        }).notNull(),
        minValue: doublePrecision('min_value').notNull(),
        maxValue: doublePrecision('max_value').notNull(),
        avgValue: doublePrecision('avg_value').notNull(),
        sumValue: doublePrecision('sum_value').notNull(),
        samples: integer('samples').notNull(),
        labels: jsonb('labels')
            .$type<Record<string, string>>()
            .notNull()
            .default({}),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        computedAt: timestamp('computed_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('service_metric_rollups_series_bucket_uniq').on(
            table.seriesKey,
            table.bucketSeconds,
            table.bucketStart
        ),
        index('service_metric_rollups_scope_metric_bucket_idx').on(
            table.organizationId,
            table.projectId,
            table.serviceId,
            table.metric,
            table.bucketSeconds,
            table.bucketStart
        ),
        index('service_metric_rollups_service_env_bucket_idx').on(
            table.serviceId,
            table.environment,
            table.bucketStart
        ),
        index('service_metric_rollups_bucket_idx').on(table.bucketStart),
        index('service_metric_rollups_expires_idx').on(table.expiresAt),
    ]
)

export type ServiceMetricSampleRow = typeof serviceMetricSamples.$inferSelect
export type NewServiceMetricSampleRow = typeof serviceMetricSamples.$inferInsert
export type ServiceMetricRollupRow = typeof serviceMetricRollups.$inferSelect
export type NewServiceMetricRollupRow = typeof serviceMetricRollups.$inferInsert

/** One service's measured sample or bucket, as the read API consumes it. */
export type ServiceMetricBucket = {
    readonly at: Date
    readonly min: number
    readonly max: number
    readonly avg: number
    readonly sum: number
    readonly samples: number
}
