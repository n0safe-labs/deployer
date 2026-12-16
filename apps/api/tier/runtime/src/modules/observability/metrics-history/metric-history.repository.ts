import { sql } from 'drizzle-orm'

import type { ServiceMetricBucket } from '@deployer/schema/global/runtime/metric-sample'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type MetricHistoryQueryInput = {
    readonly organizationId: string
    readonly serviceId: string
    readonly projectId?: string | undefined
    readonly environment?: string | undefined
    readonly metric?: string | undefined
    readonly from: Date
    readonly to: Date
    readonly stepSeconds: number
    readonly limit: number
}

function numberOrZero(value: unknown): number {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
}

function dateOf(value: unknown): Date | null {
    if (value instanceof Date)
        return Number.isFinite(value.getTime()) ? value : null
    if (typeof value === 'string') {
        const parsed = new Date(value)
        return Number.isFinite(parsed.getTime()) ? parsed : null
    }
    return null
}

function bucketOf(
    row: Readonly<Record<string, unknown>>
): ServiceMetricBucket | null {
    const at = dateOf(row.bucket_start ?? row.at)
    if (at === null) return null
    const samples = Math.trunc(numberOrZero(row.samples))
    if (samples <= 0) return null
    return {
        at,
        min: numberOrZero(row.min_value ?? row.min),
        max: numberOrZero(row.max_value ?? row.max),
        avg: numberOrZero(row.avg_value ?? row.avg),
        sum: numberOrZero(row.sum_value ?? row.sum),
        samples,
    }
}

function rowCountOf(result: unknown): number {
    const value = result as {
        readonly rowCount?: unknown
        readonly rows?: readonly unknown[]
    }
    if (typeof value.rowCount === 'number') return value.rowCount
    return Array.isArray(value.rows) ? value.rows.length : 0
}

/**
 * Drizzle/SQL access for per-service metric history.
 *
 * Every statement is parameterized through `sql` bound values. Collection only
 * copies real `metric_samples` rows joined to real services (never fabricating
 * a zero or a service row); rollups are recomputed from raw rows with
 * `ON CONFLICT DO UPDATE` replace semantics so re-running is idempotent.
 */
export class MetricHistoryRepository {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    /** Copy real platform metric samples for services into the tenant-scoped store. */
    async collectSamples(input: {
        readonly at: Date
        readonly since: Date
        readonly expiresAt: Date
    }): Promise<number> {
        const result = await this.databaseService.db.execute(sql`
            INSERT INTO service_metric_samples (
                organization_id,
                project_id,
                service_id,
                environment,
                series_key,
                source,
                metric,
                kind,
                value,
                labels,
                observed_at,
                expires_at
            )
            SELECT
                s.organization_id,
                s.project_id,
                ms.service_id,
                NULLIF(ms.labels ->> 'environment', ''),
                ms.series_key,
                ms.source,
                ms.metric,
                ms.kind,
                ms.value,
                ms.labels,
                ms.observed_at,
                ${input.expiresAt}::timestamptz
            FROM metric_samples AS ms
            JOIN services AS s ON s.id = ms.service_id
            WHERE ms.service_id IS NOT NULL
              AND ms.observed_at >= ${input.since}::timestamptz
              AND ms.observed_at <= ${input.at}::timestamptz
            ON CONFLICT (series_key, observed_at) DO NOTHING
            RETURNING id
        `)
        return rowCountOf(result)
    }

    /**
     * Recompute rollups from raw samples in the window. The unique bucket key
     * replaces existing rows (`DO UPDATE`), never increments them.
     */
    async recomputeRollups(input: {
        readonly at: Date
        readonly from: Date
        readonly bucketSeconds: number
        readonly expiresAt: Date
    }): Promise<number> {
        const result = await this.databaseService.db.execute(sql`
            INSERT INTO service_metric_rollups (
                organization_id,
                project_id,
                service_id,
                environment,
                series_key,
                source,
                metric,
                kind,
                bucket_seconds,
                bucket_start,
                min_value,
                max_value,
                avg_value,
                sum_value,
                samples,
                labels,
                expires_at,
                computed_at
            )
            SELECT
                sms.organization_id,
                sms.project_id,
                sms.service_id,
                sms.environment,
                sms.series_key,
                sms.source,
                sms.metric,
                sms.kind,
                ${input.bucketSeconds}::int,
                to_timestamp(
                    floor(extract(epoch FROM sms.observed_at) / ${input.bucketSeconds})
                    * ${input.bucketSeconds}
                ),
                MIN(sms.value),
                MAX(sms.value),
                AVG(sms.value),
                SUM(sms.value),
                COUNT(*)::int,
                sms.labels,
                ${input.expiresAt}::timestamptz,
                ${input.at}::timestamptz
            FROM service_metric_samples AS sms
            WHERE sms.observed_at >= ${input.from}::timestamptz
              AND sms.observed_at <= ${input.at}::timestamptz
            GROUP BY
                sms.organization_id,
                sms.project_id,
                sms.service_id,
                sms.environment,
                sms.series_key,
                sms.source,
                sms.metric,
                sms.kind,
                sms.labels,
                to_timestamp(
                    floor(extract(epoch FROM sms.observed_at) / ${input.bucketSeconds})
                    * ${input.bucketSeconds}
                )
            ON CONFLICT (series_key, bucket_seconds, bucket_start) DO UPDATE
            SET
                organization_id = EXCLUDED.organization_id,
                project_id = EXCLUDED.project_id,
                service_id = EXCLUDED.service_id,
                environment = EXCLUDED.environment,
                source = EXCLUDED.source,
                metric = EXCLUDED.metric,
                kind = EXCLUDED.kind,
                min_value = EXCLUDED.min_value,
                max_value = EXCLUDED.max_value,
                avg_value = EXCLUDED.avg_value,
                sum_value = EXCLUDED.sum_value,
                samples = EXCLUDED.samples,
                labels = EXCLUDED.labels,
                expires_at = EXCLUDED.expires_at,
                computed_at = EXCLUDED.computed_at
            RETURNING id
        `)
        return rowCountOf(result)
    }

    async prune(input: {
        readonly at: Date
        readonly rawCutoff: Date
        readonly rollupCutoff: Date
    }): Promise<{ readonly raw: number; readonly rollups: number }> {
        const raw = await this.databaseService.db.execute(sql`
            DELETE FROM service_metric_samples
            WHERE observed_at < ${input.rawCutoff}::timestamptz
               OR expires_at < ${input.at}::timestamptz
        `)
        const rollups = await this.databaseService.db.execute(sql`
            DELETE FROM service_metric_rollups
            WHERE bucket_start < ${input.rollupCutoff}::timestamptz
               OR expires_at < ${input.at}::timestamptz
        `)
        return {
            raw: rowCountOf(raw),
            rollups: rowCountOf(rollups),
        }
    }

    private scopeClause(input: MetricHistoryQueryInput) {
        return sql`
            organization_id = ${input.organizationId}
            AND service_id = ${input.serviceId}
            ${input.projectId === undefined ? sql`` : sql`AND project_id = ${input.projectId}`}
            ${input.environment === undefined ? sql`` : sql`AND environment = ${input.environment}`}
            ${input.metric === undefined ? sql`` : sql`AND metric = ${input.metric}`}
        `
    }

    /** Read stored rollups aggregated onto the requested read grid. */
    async readRollupBuckets(
        input: MetricHistoryQueryInput
    ): Promise<readonly ServiceMetricBucket[]> {
        const result = await this.databaseService.db.execute(sql`
            SELECT
                to_timestamp(
                    floor(extract(epoch FROM bucket_start) / ${input.stepSeconds})
                    * ${input.stepSeconds}
                ) AS bucket_start,
                MIN(min_value) AS min_value,
                MAX(max_value) AS max_value,
                SUM(sum_value) / NULLIF(SUM(samples), 0) AS avg_value,
                SUM(sum_value) AS sum_value,
                SUM(samples)::int AS samples
            FROM service_metric_rollups
            WHERE ${this.scopeClause(input)}
              AND bucket_start >= ${input.from}::timestamptz
              AND bucket_start < ${input.to}::timestamptz
            GROUP BY 1
            ORDER BY 1 ASC
            LIMIT ${input.limit}
        `)
        return (result.rows as readonly Record<string, unknown>[])
            .map(bucketOf)
            .filter((bucket): bucket is ServiceMetricBucket => bucket !== null)
    }

    /** Fallback read from raw samples when no rollup bucket exists yet. */
    async readRawBuckets(
        input: MetricHistoryQueryInput
    ): Promise<readonly ServiceMetricBucket[]> {
        const result = await this.databaseService.db.execute(sql`
            SELECT
                to_timestamp(
                    floor(extract(epoch FROM observed_at) / ${input.stepSeconds})
                    * ${input.stepSeconds}
                ) AS bucket_start,
                MIN(value) AS min_value,
                MAX(value) AS max_value,
                AVG(value) AS avg_value,
                SUM(value) AS sum_value,
                COUNT(*)::int AS samples
            FROM service_metric_samples
            WHERE ${this.scopeClause(input)}
              AND observed_at >= ${input.from}::timestamptz
              AND observed_at < ${input.to}::timestamptz
            GROUP BY 1
            ORDER BY 1 ASC
            LIMIT ${input.limit}
        `)
        return (result.rows as readonly Record<string, unknown>[])
            .map(bucketOf)
            .filter((bucket): bucket is ServiceMetricBucket => bucket !== null)
    }
}
