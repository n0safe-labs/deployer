import { and, asc, desc, eq, isNull, lt, ne, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    metricIngestState,
    metricRollups,
    metricSamples,
    type MetricKind,
    type MetricSource,
} from '@deployer/schema/global/platform/metric-sample'
import {
    observabilityDashboardPanels,
    observabilityDashboards,
    type DashboardPanelAggregation,
    type DashboardPanelKind,
} from '@deployer/schema/global/platform/observability-dashboard'
import {
    retentionPolicies,
    type RetentionPolicyRow,
} from '@deployer/schema/global/platform/retention'
import { services } from '@deployer/schema/global/project/deployment'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/**
 * Drizzle over the platform telemetry tables.
 *
 * ── WHY THE AGGREGATION IS IN SQL ──────────────────────────────────────────
 * A bucket is `floor(epoch / step) * step` over potentially millions of rows;
 * doing that in the database is one scan, while doing it in the BFF is a
 * transfer of every sample. `GROUP BY 1` groups by the bucket timestamp the
 * SELECT already computed, so no expression is repeated by hand.
 *
 * ── WHY A SERIES KEY IS NEVER PARSED ──────────────────────────────────────
 * The writer owns the key (`sha256(source|service|metric|sorted labels)`) and
 * every read treats it as opaque. Two writers that serialize the same labels
 * differently cannot split a series into two keys.
 *
 * ── WHY AN EMPTY BUCKET IS NOT A ROW ──────────────────────────────────────
 * This file returns only buckets the database found. A synthesized zero would
 * become a real measurement downstream, so the "no data" verdict belongs to
 * the service, never to a `COALESCE`.
 */

/** The scalar columns a sample insert carries. */
export type MetricSampleWrite = {
    readonly seriesKey: string
    readonly source: MetricSource
    readonly serviceId: string | null
    readonly metric: string
    readonly kind: MetricKind
    readonly value: number
    readonly labels: Record<string, string>
    readonly observedAt: Date
}

/** One aggregated bucket, already on the requested step grid. */
export type MetricSeriesBucket = {
    readonly at: Date
    readonly min: number
    readonly max: number
    readonly avg: number
    readonly sum: number
    readonly samples: number
}

export type SeriesQuery = {
    readonly metric: string
    readonly serviceId: string | null
    readonly from: Date
    readonly to: Date
    readonly stepSeconds: number
}

export type RollupWindow = {
    readonly bucketSeconds: number
    readonly from: Date
    readonly to: Date
}

export type RawMetricCatalogEntry = {
    readonly name: string
    readonly kind: MetricKind
    readonly seriesCount: number
    readonly oldestAt: Date | null
    readonly newestAt: Date | null
}

export type RawMetricService = {
    readonly id: string
    readonly name: string
}

/** The sampler's heartbeat row, normalized out of Drizzle's wide row type. */
export type RawIngestState = {
    readonly lastStartedAt: Date | null
    readonly lastFinishedAt: Date | null
    readonly lastSuccessAt: Date | null
    readonly lastError: string | null
    readonly sampledContainers: number
    readonly writtenSamples: number
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
}

export type FinishIngestInput = {
    readonly owner: string
    readonly startedAt: Date
    readonly finishedAt: Date
    /**
     * Whether the tick produced any sample at all. The container leg may fail
     * while the DB baseline succeeded: `success` stays true and `error` still
     * names the partial failure, so `lastSuccessAt` and `lastError` can both be
     * current.
     */
    readonly success: boolean
    /** The tick's failure, verbatim; null means every source succeeded. */
    readonly error: string | null
    readonly sampledContainers: number
    readonly writtenSamples: number
}

export type EvaluatorReadInput = {
    readonly metrics: readonly string[]
    readonly serviceId: string | null
    readonly at: Date
    readonly maxAgeMs: number
}

export type EvaluatorReading = {
    readonly metric: string
    readonly value: number
    readonly observedAt: Date
}

export type RawDashboardPanelRow = {
    readonly id: string
    readonly title: string
    readonly kind: DashboardPanelKind
    readonly metric: string
    readonly serviceId: string | null
    readonly aggregation: DashboardPanelAggregation
    readonly stepSeconds: number | null
    readonly position: number
    readonly options: Record<string, unknown>
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RawDashboardRow = {
    readonly id: string
    readonly name: string
    readonly description: string | null
    readonly timeRangeSeconds: number
    readonly stepSeconds: number
    readonly isDefault: boolean
    readonly createdBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
    readonly panels: RawDashboardPanelRow[]
}

export type DashboardContentInput = {
    readonly name: string
    readonly description: string | null
    readonly timeRangeSeconds: number
    readonly stepSeconds: number
    readonly isDefault: boolean
    readonly createdBy: string | null
}

/** A partial dashboard edit; absent fields are left untouched. */
export type DashboardPatch = {
    readonly name?: string
    readonly description?: string | null
    readonly timeRangeSeconds?: number
    readonly stepSeconds?: number
    readonly isDefault?: boolean
}

export type DashboardPanelWrite = {
    readonly title: string
    readonly kind: DashboardPanelKind
    readonly metric: string
    readonly serviceId: string | null
    readonly aggregation: DashboardPanelAggregation
    readonly stepSeconds: number | null
    readonly position: number
    readonly options: Record<string, unknown>
}

function numberOrZero(value: unknown): number {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
}

function dateOf(value: unknown): Date | null {
    if (value instanceof Date) return value
    if (typeof value === 'string') {
        const parsed = new Date(value)
        return Number.isNaN(parsed.getTime()) ? null : parsed
    }
    return null
}

function textOrNull(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null
}

function bucketOf(
    row: Readonly<Record<string, unknown>>
): MetricSeriesBucket | null {
    const at = dateOf(row.bucket_start)
    if (at === null) return null
    return {
        at,
        min: numberOrZero(row.min_value),
        max: numberOrZero(row.max_value),
        avg: numberOrZero(row.avg_value),
        sum: numberOrZero(row.sum_value),
        samples: Math.trunc(numberOrZero(row.samples)),
    }
}

/** The optional service predicate, shared by both series queries. */
function serviceClause(serviceId: string | null) {
    return serviceId === null ? sql`` : sql` AND service_id = ${serviceId}`
}

class MetricStoreRepositoryImpl implements MetricStoreRepositoryShape {
    insertSamples(
        rows: readonly MetricSampleWrite[]
    ): ReturnType<MetricStoreRepositoryShape['insertSamples']> {
        return Effect.gen(function* () {
            if (rows.length === 0) return 0
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const inserted = await db
                    .insert(metricSamples)
                    .values([...rows])
                    .onConflictDoNothing()
                    .returning({ id: metricSamples.id })
                return inserted.length
            })
        })
    }

    queryRawSeries(
        input: SeriesQuery
    ): ReturnType<MetricStoreRepositoryShape['queryRawSeries']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const result = await db.execute(sql`
                    SELECT
                        to_timestamp(
                            floor(extract(epoch from observed_at) / ${input.stepSeconds})
                            * ${input.stepSeconds}
                        ) AS bucket_start,
                        MIN(value) AS min_value,
                        MAX(value) AS max_value,
                        AVG(value) AS avg_value,
                        SUM(value) AS sum_value,
                        COUNT(*)::int AS samples
                    FROM metric_samples
                    WHERE metric = ${input.metric}
                      AND observed_at >= ${input.from}
                      AND observed_at < ${input.to}${serviceClause(input.serviceId)}
                    GROUP BY 1
                    ORDER BY 1 ASC
                `)
                return (result.rows as Readonly<Record<string, unknown>>[])
                    .map(bucketOf)
                    .filter(
                        (bucket): bucket is MetricSeriesBucket =>
                            bucket !== null
                    )
            })
        })
    }

    /**
     * Rollups are re-aggregated with a WEIGHTED average: `sum(sum_value)` over
     * `sum(samples)` is the mean of the underlying samples, while `avg(avg_value)`
     * would weight a sparse bucket as heavily as a full one.
     */
    queryRollupSeries(
        input: SeriesQuery
    ): ReturnType<MetricStoreRepositoryShape['queryRollupSeries']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const result = await db.execute(sql`
                    SELECT
                        to_timestamp(
                            floor(extract(epoch from bucket_start) / ${input.stepSeconds})
                            * ${input.stepSeconds}
                        ) AS bucket_start,
                        MIN(min_value) AS min_value,
                        MAX(max_value) AS max_value,
                        SUM(sum_value) / NULLIF(SUM(samples), 0) AS avg_value,
                        SUM(sum_value) AS sum_value,
                        SUM(samples)::int AS samples
                    FROM metric_rollups
                    WHERE metric = ${input.metric}
                      AND bucket_start >= ${input.from}
                      AND bucket_start < ${input.to}${serviceClause(input.serviceId)}
                    GROUP BY 1
                    ORDER BY 1 ASC
                `)
                return (result.rows as Readonly<Record<string, unknown>>[])
                    .map(bucketOf)
                    .filter(
                        (bucket): bucket is MetricSeriesBucket =>
                            bucket !== null
                    )
            })
        })
    }

    oldestSampleAt(): ReturnType<MetricStoreRepositoryShape['oldestSampleAt']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({ at: metricSamples.observedAt })
                    .from(metricSamples)
                    .orderBy(asc(metricSamples.observedAt))
                    .limit(1)
                return rows[0]?.at ?? null
            })
        })
    }

    newestSampleAt(): ReturnType<MetricStoreRepositoryShape['newestSampleAt']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({ at: metricSamples.observedAt })
                    .from(metricSamples)
                    .orderBy(desc(metricSamples.observedAt))
                    .limit(1)
                return rows[0]?.at ?? null
            })
        })
    }

    /** The oldest rollup still kept; the retention start of the downsampled read. */
    oldestRollupAt(): ReturnType<MetricStoreRepositoryShape['oldestRollupAt']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({ at: metricRollups.bucketStart })
                    .from(metricRollups)
                    .orderBy(asc(metricRollups.bucketStart))
                    .limit(1)
                return rows[0]?.at ?? null
            })
        })
    }

    /** Stored retention policy rows; metric scopes are picked by the resolver. */
    readRetentionPolicies(): ReturnType<
        MetricStoreRepositoryShape['readRetentionPolicies']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                db.select().from(retentionPolicies)
            )
        })
    }

    /** Distinct metrics with their series count and observed range. */
    listCatalog(): ReturnType<MetricStoreRepositoryShape['listCatalog']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const result = await db.execute(sql`
                    SELECT
                        metric,
                        kind,
                        COUNT(DISTINCT series_key)::int AS series_count,
                        MIN(observed_at) AS oldest_at,
                        MAX(observed_at) AS newest_at
                    FROM metric_samples
                    GROUP BY metric, kind
                    ORDER BY metric ASC
                `)
                return (result.rows as Readonly<Record<string, unknown>>[])
                    .map((row): RawMetricCatalogEntry | null => {
                        const name = textOrNull(row.metric)
                        const kind = textOrNull(row.kind)
                        if (name === null || kind === null) return null
                        return {
                            name,
                            kind: kind as MetricKind,
                            seriesCount: Math.trunc(
                                numberOrZero(row.series_count)
                            ),
                            oldestAt: dateOf(row.oldest_at),
                            newestAt: dateOf(row.newest_at),
                        }
                    })
                    .filter(
                        (entry): entry is RawMetricCatalogEntry =>
                            entry !== null
                    )
            })
        })
    }

    /** The service picker's rows; bounded so a huge install cannot bloat a response. */
    listServices(): ReturnType<MetricStoreRepositoryShape['listServices']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({ id: services.id, name: services.name })
                    .from(services)
                    .orderBy(asc(services.name))
                    .limit(500)
                return rows.map((row): RawMetricService => ({
                    id: row.id,
                    name: row.name,
                }))
            })
        })
    }

    /**
     * Recompute every rollup bucket in `[from, to)` in one statement.
     *
     * The bucket is REPLACED on conflict, never incremented: a late sample, a
     * backfill or a restart cannot double-count, because the row is the whole
     * truth for its window.
     */
    upsertRollups(
        input: RollupWindow
    ): ReturnType<MetricStoreRepositoryShape['upsertRollups']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            yield* storage(database, async (db) => {
                await db.execute(sql`
                    INSERT INTO metric_rollups (
                        series_key,
                        source,
                        service_id,
                        metric,
                        kind,
                        bucket_seconds,
                        bucket_start,
                        min_value,
                        max_value,
                        avg_value,
                        sum_value,
                        samples,
                        labels
                    )
                    SELECT
                        series_key,
                        source,
                        service_id,
                        metric,
                        kind,
                        ${input.bucketSeconds},
                        to_timestamp(bucket_epoch),
                        min_value,
                        max_value,
                        avg_value,
                        sum_value,
                        samples,
                        labels
                    FROM (
                        SELECT
                            series_key,
                            source,
                            service_id,
                            metric,
                            kind,
                            labels,
                            floor(
                                extract(epoch from observed_at)
                                / ${input.bucketSeconds}
                            ) * ${input.bucketSeconds} AS bucket_epoch,
                            MIN(value) AS min_value,
                            MAX(value) AS max_value,
                            AVG(value) AS avg_value,
                            SUM(value) AS sum_value,
                            COUNT(*)::int AS samples
                        FROM metric_samples
                        WHERE observed_at >= ${input.from}
                          AND observed_at < ${input.to}
                        GROUP BY
                            series_key,
                            source,
                            service_id,
                            metric,
                            kind,
                            labels,
                            bucket_epoch
                    ) AS buckets
                    ON CONFLICT (series_key, bucket_seconds, bucket_start)
                    DO UPDATE SET
                        min_value = EXCLUDED.min_value,
                        max_value = EXCLUDED.max_value,
                        avg_value = EXCLUDED.avg_value,
                        sum_value = EXCLUDED.sum_value,
                        samples = EXCLUDED.samples,
                        labels = EXCLUDED.labels
                `)
            })
        })
    }

    pruneSamples(
        before: Date
    ): ReturnType<MetricStoreRepositoryShape['pruneSamples']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            yield* storage(database, async (db) => {
                await db
                    .delete(metricSamples)
                    .where(lt(metricSamples.observedAt, before))
            })
        })
    }

    pruneRollups(
        before: Date
    ): ReturnType<MetricStoreRepositoryShape['pruneRollups']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            yield* storage(database, async (db) => {
                await db
                    .delete(metricRollups)
                    .where(lt(metricRollups.bucketStart, before))
            })
        })
    }

    readIngestState(): ReturnType<
        MetricStoreRepositoryShape['readIngestState']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select()
                    .from(metricIngestState)
                    .where(eq(metricIngestState.id, 'default'))
                    .limit(1)
                const row = rows[0]
                if (row === undefined) return null
                return {
                    lastStartedAt: row.lastStartedAt,
                    lastFinishedAt: row.lastFinishedAt,
                    lastSuccessAt: row.lastSuccessAt,
                    lastError: row.lastError,
                    sampledContainers: row.sampledContainers,
                    writtenSamples: row.writtenSamples,
                    leaseOwner: row.leaseOwner,
                    leaseExpiresAt: row.leaseExpiresAt,
                }
            })
        })
    }

    /**
     * Take the singleton ingest lease, if it is free or expired.
     *
     * One statement makes the decision atomic across replicas: the UPDATE only
     * matches a free lease, and `RETURNING id` is the proof this caller won.
     */
    claimIngestLease(
        owner: string,
        ttlMs: number
    ): ReturnType<MetricStoreRepositoryShape['claimIngestLease']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const result = await db.execute(sql`
                    UPDATE metric_ingest_state
                    SET
                        lease_owner = ${owner},
                        lease_expires_at = now() + (${ttlMs}::double precision * interval '1 millisecond'),
                        last_started_at = now(),
                        updated_at = now()
                    WHERE id = 'default'
                      AND (lease_expires_at IS NULL OR lease_expires_at < now())
                    RETURNING id
                `)
                return result.rows.length > 0
            })
        })
    }

    /**
     * Record the tick's outcome and release only THIS owner's lease.
     *
     * The owner predicate matters: a tick that overran its lease must not clear
     * a lease another replica has since taken. `lastSuccessAt` moves whenever the
     * tick wrote any sample (the DB baseline is a real measurement even if the
     * container leg was refused); `lastError` is kept verbatim on every failure.
     */
    finishIngest(
        input: FinishIngestInput
    ): ReturnType<MetricStoreRepositoryShape['finishIngest']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            yield* storage(database, async (db) => {
                await db
                    .update(metricIngestState)
                    .set({
                        lastStartedAt: input.startedAt,
                        lastFinishedAt: input.finishedAt,
                        ...(input.success
                            ? { lastSuccessAt: input.finishedAt }
                            : {}),
                        lastError: input.error,
                        sampledContainers: input.sampledContainers,
                        writtenSamples: input.writtenSamples,
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        updatedAt: input.finishedAt,
                    })
                    .where(
                        and(
                            eq(metricIngestState.id, 'default'),
                            or(
                                isNull(metricIngestState.leaseOwner),
                                eq(metricIngestState.leaseOwner, input.owner)
                            )
                        )
                    )
            })
        })
    }

    /**
     * The newest reading of each named metric at or before `at`.
     *
     * `DISTINCT ON (metric)` is one pass per metric, not a scan per series: the
     * alert evaluator asks for a handful of platform metrics and needs the value
     * that was true at its decision instant, not the latest value overall.
     */
    readsForEvaluator(
        input: EvaluatorReadInput
    ): ReturnType<MetricStoreRepositoryShape['readsForEvaluator']> {
        return Effect.gen(function* () {
            if (input.metrics.length === 0) return []
            const database = yield* DatabasePort
            const metricList = sql.join(
                input.metrics.map((metric) => sql`${metric}`),
                sql`, `
            )
            const minAt = new Date(input.at.getTime() - input.maxAgeMs)
            return yield* storage(database, async (db) => {
                const result = await db.execute(sql`
                    SELECT DISTINCT ON (metric)
                        metric,
                        value,
                        observed_at
                    FROM metric_samples
                    WHERE metric IN (${metricList})
                      AND observed_at <= ${input.at}
                      AND observed_at >= ${minAt}${serviceClause(input.serviceId)}
                    ORDER BY metric ASC, observed_at DESC
                `)
                return (result.rows as Readonly<Record<string, unknown>>[])
                    .map((row): EvaluatorReading | null => {
                        const metric = textOrNull(row.metric)
                        const observedAt = dateOf(row.observed_at)
                        if (metric === null || observedAt === null) return null
                        return {
                            metric,
                            value: numberOrZero(row.value),
                            observedAt,
                        }
                    })
                    .filter(
                        (reading): reading is EvaluatorReading =>
                            reading !== null
                    )
            })
        })
    }

    listDashboards(): ReturnType<MetricStoreRepositoryShape['listDashboards']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [dashboardRows, panelRows] = await Promise.all([
                    db
                        .select()
                        .from(observabilityDashboards)
                        .orderBy(asc(observabilityDashboards.createdAt)),
                    db
                        .select()
                        .from(observabilityDashboardPanels)
                        .orderBy(asc(observabilityDashboardPanels.position)),
                ])
                const panelsByDashboard = new Map<
                    string,
                    RawDashboardPanelRow[]
                >()
                for (const panel of panelRows) {
                    const list = panelsByDashboard.get(panel.dashboardId)
                    if (list === undefined) {
                        panelsByDashboard.set(panel.dashboardId, [
                            toPanelRow(panel),
                        ])
                    } else {
                        list.push(toPanelRow(panel))
                    }
                }
                return dashboardRows.map((row) =>
                    toDashboardRow(row, panelsByDashboard.get(row.id) ?? [])
                )
            })
        })
    }

    createDashboard(
        input: DashboardContentInput,
        panels: readonly DashboardPanelWrite[]
    ): ReturnType<MetricStoreRepositoryShape['createDashboard']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) =>
                db.transaction(async (tx) => {
                    // The partial unique index allows one default, so clear the
                    // others BEFORE inserting the new true row.
                    if (input.isDefault) {
                        await tx
                            .update(observabilityDashboards)
                            .set({ isDefault: false })
                            .where(eq(observabilityDashboards.isDefault, true))
                    }
                    const inserted = await tx
                        .insert(observabilityDashboards)
                        .values({
                            name: input.name,
                            description: input.description,
                            timeRangeSeconds: input.timeRangeSeconds,
                            stepSeconds: input.stepSeconds,
                            isDefault: input.isDefault,
                            createdBy: input.createdBy,
                        })
                        .returning()
                    const row = inserted[0]
                    if (row === undefined) {
                        throw new Error('dashboard insert returned no row')
                    }
                    if (panels.length > 0) {
                        await tx.insert(observabilityDashboardPanels).values(
                            panels.map((panel) => ({
                                ...panel,
                                dashboardId: row.id,
                            }))
                        )
                    }
                    const panelRows = await tx
                        .select()
                        .from(observabilityDashboardPanels)
                        .where(
                            eq(observabilityDashboardPanels.dashboardId, row.id)
                        )
                        .orderBy(asc(observabilityDashboardPanels.position))
                    return toDashboardRow(row, panelRows.map(toPanelRow))
                })
            )
        })
    }

    updateDashboard(
        id: string,
        input: DashboardPatch,
        panels?: readonly DashboardPanelWrite[]
    ): ReturnType<MetricStoreRepositoryShape['updateDashboard']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) =>
                db.transaction(async (tx) => {
                    if (input.isDefault === true) {
                        await tx
                            .update(observabilityDashboards)
                            .set({ isDefault: false })
                            .where(
                                and(
                                    eq(observabilityDashboards.isDefault, true),
                                    ne(observabilityDashboards.id, id)
                                )
                            )
                    }
                    const changes: {
                        name?: string
                        description?: string | null
                        timeRangeSeconds?: number
                        stepSeconds?: number
                        isDefault?: boolean
                        updatedAt: Date
                    } = { updatedAt: new Date() }
                    if (input.name !== undefined) changes.name = input.name
                    if (input.description !== undefined) {
                        changes.description = input.description
                    }
                    if (input.timeRangeSeconds !== undefined) {
                        changes.timeRangeSeconds = input.timeRangeSeconds
                    }
                    if (input.stepSeconds !== undefined) {
                        changes.stepSeconds = input.stepSeconds
                    }
                    if (input.isDefault !== undefined) {
                        changes.isDefault = input.isDefault
                    }
                    const updated = await tx
                        .update(observabilityDashboards)
                        .set(changes)
                        .where(eq(observabilityDashboards.id, id))
                        .returning()
                    const row = updated[0]
                    if (row === undefined) return null

                    if (panels !== undefined) {
                        await tx
                            .delete(observabilityDashboardPanels)
                            .where(
                                eq(observabilityDashboardPanels.dashboardId, id)
                            )
                        if (panels.length > 0) {
                            await tx
                                .insert(observabilityDashboardPanels)
                                .values(
                                    panels.map((panel) => ({
                                        ...panel,
                                        dashboardId: id,
                                    }))
                                )
                        }
                    }
                    const panelRows = await tx
                        .select()
                        .from(observabilityDashboardPanels)
                        .where(eq(observabilityDashboardPanels.dashboardId, id))
                        .orderBy(asc(observabilityDashboardPanels.position))
                    return toDashboardRow(row, panelRows.map(toPanelRow))
                })
            )
        })
    }

    deleteDashboard(
        id: string
    ): ReturnType<MetricStoreRepositoryShape['deleteDashboard']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .delete(observabilityDashboards)
                    .where(eq(observabilityDashboards.id, id))
                    .returning({ id: observabilityDashboards.id })
                return rows.length > 0
            })
        })
    }
}

function toPanelRow(
    row: typeof observabilityDashboardPanels.$inferSelect
): RawDashboardPanelRow {
    return {
        id: row.id,
        title: row.title,
        kind: row.kind,
        metric: row.metric,
        serviceId: row.serviceId,
        aggregation: row.aggregation,
        stepSeconds: row.stepSeconds,
        position: row.position,
        options: row.options,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toDashboardRow(
    row: typeof observabilityDashboards.$inferSelect,
    panels: readonly RawDashboardPanelRow[]
): RawDashboardRow {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        timeRangeSeconds: row.timeRangeSeconds,
        stepSeconds: row.stepSeconds,
        isDefault: row.isDefault,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        panels: [...panels],
    }
}

export type MetricStoreRepositoryShape = {
    readonly insertSamples: (
        rows: readonly MetricSampleWrite[]
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    readonly queryRawSeries: (
        input: SeriesQuery
    ) => Effect.Effect<
        readonly MetricSeriesBucket[],
        StorageFailure,
        DatabasePort
    >
    readonly queryRollupSeries: (
        input: SeriesQuery
    ) => Effect.Effect<
        readonly MetricSeriesBucket[],
        StorageFailure,
        DatabasePort
    >
    readonly oldestSampleAt: () => Effect.Effect<
        Date | null,
        StorageFailure,
        DatabasePort
    >
    readonly newestSampleAt: () => Effect.Effect<
        Date | null,
        StorageFailure,
        DatabasePort
    >
    readonly oldestRollupAt: () => Effect.Effect<
        Date | null,
        StorageFailure,
        DatabasePort
    >
    readonly readRetentionPolicies: () => Effect.Effect<
        readonly RetentionPolicyRow[],
        StorageFailure,
        DatabasePort
    >
    readonly listCatalog: () => Effect.Effect<
        readonly RawMetricCatalogEntry[],
        StorageFailure,
        DatabasePort
    >
    readonly listServices: () => Effect.Effect<
        readonly RawMetricService[],
        StorageFailure,
        DatabasePort
    >
    readonly upsertRollups: (
        input: RollupWindow
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly pruneSamples: (
        before: Date
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly pruneRollups: (
        before: Date
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly readIngestState: () => Effect.Effect<
        RawIngestState | null,
        StorageFailure,
        DatabasePort
    >
    readonly claimIngestLease: (
        owner: string,
        ttlMs: number
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly finishIngest: (
        input: FinishIngestInput
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly readsForEvaluator: (
        input: EvaluatorReadInput
    ) => Effect.Effect<
        readonly EvaluatorReading[],
        StorageFailure,
        DatabasePort
    >
    readonly listDashboards: () => Effect.Effect<
        readonly RawDashboardRow[],
        StorageFailure,
        DatabasePort
    >
    readonly createDashboard: (
        input: DashboardContentInput,
        panels: readonly DashboardPanelWrite[]
    ) => Effect.Effect<RawDashboardRow, StorageFailure, DatabasePort>
    readonly updateDashboard: (
        id: string,
        input: DashboardPatch,
        panels?: readonly DashboardPanelWrite[]
    ) => Effect.Effect<RawDashboardRow | null, StorageFailure, DatabasePort>
    readonly deleteDashboard: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
}

/** A `Context.Service`, so a service yields it and a spec provides the buckets it states. */
export class MetricStoreRepository extends Context.Service<
    MetricStoreRepository,
    MetricStoreRepositoryShape
>()('bff/MetricStoreRepository') {
    static readonly live = MetricStoreRepositoryImpl
}
