import { count, desc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    deploymentStatusSchema,
    type DeploymentStatus,
} from '@deployer/contracts-entities'
import { projects, services } from '@deployer/schema/global/project/deployment'
import { groups } from '@deployer/schema/global/project/group'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    deploymentDeadLetterJobs,
    deploymentQueueJobs,
} from '@deployer/schema/global/runtime/deployment-queue'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import {
    SLO_DEPLOYMENT_P95_THRESHOLD_MS,
    SLO_ONE_DAY_SECONDS,
    SLO_ONE_HOUR_SECONDS,
    SLO_SERVICE_LATENCY_THRESHOLD_MS,
    SLO_SIX_HOURS_SECONDS,
} from '../platform-metrics/platform-metrics.model'

import type {
    RawDeploymentCounts,
    RawInventoryCounts,
    RawProjectDeploymentSlo,
    RawQueueCounts,
    RawRecentDeployment,
    RawServiceSlo,
    RawSloWindow,
    RawSloWindows,
} from '../platform-metrics/platform-metrics.model'

/**
 * The platform-wide counts the summary needs.
 *
 * ── WHY THE BFF READS THESE ROWS ────────────────────────────────────────────
 * The project and runtime services scope a list to the caller's membership,
 * which is right for a ledger and wrong for a platform metric: a viewer with
 * no project would make a populated platform report `services: 0`. These are
 * read-only `count(*)` queries over the global tables — they do not reimplement
 * a service's rules, and they never write.
 *
 * ── WHY ONE METHOD PER FAMILY ───────────────────────────────────────────────
 * A dead table must not blank every other count. Each family is its own
 * `StorageFailure`, so the composer can name exactly what was not checked.
 * Each method runs a bounded set of queries: no per-row reads.
 */
/**
 * Normalise one aggregate row's numeric columns.
 *
 * The pg driver answers `count(*)` as a string and `percentile_cont` as a
 * numeric string; a missing aggregate is null. `Number(null)` is 0, which would
 * turn "no samples" into a real zero, so the null case is explicit.
 */
function numberOrZero(value: unknown): number {
    if (value === null || value === undefined) return 0
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : 0
}

function percentileOrNull(value: unknown): number | null {
    if (value === null || value === undefined) return null
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
}

/** A text column from the driver's untyped row; anything else is the honest empty string. */
function textOf(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

function sloWindowOf(
    row: Readonly<Record<string, unknown>>,
    prefix: 'one_hour' | 'six_hours' | 'day' | 'month'
): RawSloWindow {
    return {
        samples: numberOrZero(row[`${prefix}_samples`]),
        good: numberOrZero(row[`${prefix}_good`]),
        latencyGood: numberOrZero(row[`${prefix}_latency_good`]),
        p95Ms: percentileOrNull(row[`${prefix}_p95`]),
    }
}

function sloWindowsOf(row: Readonly<Record<string, unknown>>): RawSloWindows {
    return {
        oneHour: sloWindowOf(row, 'one_hour'),
        sixHours: sloWindowOf(row, 'six_hours'),
        day: sloWindowOf(row, 'day'),
        month: sloWindowOf(row, 'month'),
    }
}

/** The four window starts, relative to the caller's clock. */
function sloWindowStarts(now: Date): {
    readonly oneHour: Date
    readonly sixHours: Date
    readonly day: Date
    readonly month: Date
} {
    const ago = (seconds: number) => new Date(now.getTime() - seconds * 1_000)
    return {
        oneHour: ago(SLO_ONE_HOUR_SECONDS),
        sixHours: ago(SLO_SIX_HOURS_SECONDS),
        day: ago(SLO_ONE_DAY_SECONDS),
        month: ago(30 * SLO_ONE_DAY_SECONDS),
    }
}

class PlatformMetricsRepositoryImpl implements PlatformMetricsRepositoryShape {
    deploymentsByStatus(): ReturnType<
        PlatformMetricsRepositoryShape['deploymentsByStatus']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({
                        status: deployments.status,
                        value: count(),
                    })
                    .from(deployments)
                    .groupBy(deployments.status)
                const byStatus = Object.fromEntries(
                    deploymentStatusSchema.options.map((status) => [status, 0])
                ) as Record<DeploymentStatus, number>
                for (const row of rows) byStatus[row.status] = row.value
                return {
                    byStatus,
                    total: rows.reduce((total, row) => total + row.value, 0),
                }
            })
        })
    }

    recentDeployments(
        limit: number
    ): ReturnType<PlatformMetricsRepositoryShape['recentDeployments']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const rows = await db
                    .select({
                        id: deployments.id,
                        serviceId: deployments.serviceId,
                        serviceName: services.name,
                        status: deployments.status,
                        createdAt: deployments.createdAt,
                        metadata: deployments.metadata,
                    })
                    .from(deployments)
                    .leftJoin(services, eq(services.id, deployments.serviceId))
                    .orderBy(desc(deployments.createdAt))
                    .limit(Math.max(1, Math.trunc(limit)))
                return rows.map((row): RawRecentDeployment => ({
                    id: row.id,
                    serviceId: row.serviceId,
                    serviceName: row.serviceName,
                    status: row.status,
                    createdAt: row.createdAt.toISOString(),
                    metadata: row.metadata,
                }))
            })
        })
    }

    queueCounts(): ReturnType<PlatformMetricsRepositoryShape['queueCounts']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [statusRows, deadRows] = await Promise.all([
                    db
                        .select({
                            status: deploymentQueueJobs.status,
                            value: count(),
                        })
                        .from(deploymentQueueJobs)
                        .groupBy(deploymentQueueJobs.status),
                    db
                        .select({ value: count() })
                        .from(deploymentDeadLetterJobs),
                ])
                const byStatus = new Map(
                    statusRows.map((row) => [row.status, row.value])
                )
                return {
                    queued: byStatus.get('queued') ?? 0,
                    claimed: byStatus.get('claimed') ?? 0,
                    running: byStatus.get('running') ?? 0,
                    dead: deadRows[0]?.value ?? 0,
                }
            })
        })
    }

    inventoryCounts(): ReturnType<
        PlatformMetricsRepositoryShape['inventoryCounts']
    > {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const [serviceRows, projectRows, groupRows] = await Promise.all(
                    [
                        db.select({ value: count() }).from(services),
                        db.select({ value: count() }).from(projects),
                        db.select({ value: count() }).from(groups),
                    ]
                )
                return {
                    services: serviceRows[0]?.value ?? 0,
                    projects: projectRows[0]?.value ?? 0,
                    groups: groupRows[0]?.value ?? 0,
                }
            })
        })
    }

    /**
     * Service probes over the SLO windows, grouped by service.
     *
     * One scan answers every window: the `FILTER` clauses are the four windows,
     * so a service with a long history is read once, not four times. A probe is
     * a sample only when it answered `healthy` or `unhealthy`; `starting` and
     * `unknown` are not evidence either way.
     */
    serviceProbeSlo(
        now: Date
    ): ReturnType<PlatformMetricsRepositoryShape['serviceProbeSlo']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const starts = sloWindowStarts(now)
            return yield* storage(database, async (db) => {
                const result = await db.execute(sql`
                    SELECT
                        s.id AS service_id,
                        s.name AS service_name,
                        s.project_id AS project_id,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.oneHour} AND h.status IN ('healthy', 'unhealthy')) AS one_hour_samples,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.oneHour} AND h.status = 'healthy') AS one_hour_good,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.oneHour} AND h.status = 'healthy' AND h.response_time <= ${SLO_SERVICE_LATENCY_THRESHOLD_MS}) AS one_hour_latency_good,
                        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY h.response_time) FILTER (WHERE h.checked_at >= ${starts.oneHour} AND h.response_time IS NOT NULL) AS one_hour_p95,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.sixHours} AND h.status IN ('healthy', 'unhealthy')) AS six_hours_samples,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.sixHours} AND h.status = 'healthy') AS six_hours_good,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.sixHours} AND h.status = 'healthy' AND h.response_time <= ${SLO_SERVICE_LATENCY_THRESHOLD_MS}) AS six_hours_latency_good,
                        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY h.response_time) FILTER (WHERE h.checked_at >= ${starts.sixHours} AND h.response_time IS NOT NULL) AS six_hours_p95,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.day} AND h.status IN ('healthy', 'unhealthy')) AS day_samples,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.day} AND h.status = 'healthy') AS day_good,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.day} AND h.status = 'healthy' AND h.response_time <= ${SLO_SERVICE_LATENCY_THRESHOLD_MS}) AS day_latency_good,
                        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY h.response_time) FILTER (WHERE h.checked_at >= ${starts.day} AND h.response_time IS NOT NULL) AS day_p95,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.month} AND h.status IN ('healthy', 'unhealthy')) AS month_samples,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.month} AND h.status = 'healthy') AS month_good,
                        COUNT(*) FILTER (WHERE h.checked_at >= ${starts.month} AND h.status = 'healthy' AND h.response_time <= ${SLO_SERVICE_LATENCY_THRESHOLD_MS}) AS month_latency_good,
                        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY h.response_time) FILTER (WHERE h.checked_at >= ${starts.month} AND h.response_time IS NOT NULL) AS month_p95
                    FROM health_checks h
                    JOIN services s ON s.id = h.service_id
                    WHERE h.checked_at >= ${starts.month}
                    GROUP BY s.id, s.name, s.project_id
                `)
                return (result.rows as Readonly<Record<string, unknown>>[]).map(
                    (row): RawServiceSlo => ({
                        serviceId: textOf(row.service_id),
                        projectId: textOf(row.project_id),
                        serviceName: textOf(row.service_name),
                        windows: sloWindowsOf(row),
                    })
                )
            })
        })
    }

    /**
     * Finished releases over the SLO windows, grouped by project.
     *
     * Only `success` and `failed` are samples: a cancelled or in-flight release
     * never had an outcome to judge. The latency good count and p95 use
     * successful rollouts only, and the duration is wall-clock from creation to
     * `deploy_completed_at` — the number the release page already shows.
     */
    projectDeploymentSlo(
        now: Date
    ): ReturnType<PlatformMetricsRepositoryShape['projectDeploymentSlo']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const starts = sloWindowStarts(now)
            return yield* storage(database, async (db) => {
                const result = await db.execute(sql`
                    SELECT
                        p.id AS project_id,
                        p.name AS project_name,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.oneHour} AND d.status IN ('success', 'failed')) AS one_hour_samples,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.oneHour} AND d.status = 'success') AS one_hour_good,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.oneHour} AND d.status = 'success' AND d.deploy_completed_at IS NOT NULL AND EXTRACT(EPOCH FROM (d.deploy_completed_at - d.created_at)) * 1000 <= ${SLO_DEPLOYMENT_P95_THRESHOLD_MS}) AS one_hour_latency_good,
                        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (d.deploy_completed_at - d.created_at)) * 1000) FILTER (WHERE d.created_at >= ${starts.oneHour} AND d.status = 'success' AND d.deploy_completed_at IS NOT NULL) AS one_hour_p95,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.sixHours} AND d.status IN ('success', 'failed')) AS six_hours_samples,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.sixHours} AND d.status = 'success') AS six_hours_good,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.sixHours} AND d.status = 'success' AND d.deploy_completed_at IS NOT NULL AND EXTRACT(EPOCH FROM (d.deploy_completed_at - d.created_at)) * 1000 <= ${SLO_DEPLOYMENT_P95_THRESHOLD_MS}) AS six_hours_latency_good,
                        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (d.deploy_completed_at - d.created_at)) * 1000) FILTER (WHERE d.created_at >= ${starts.sixHours} AND d.status = 'success' AND d.deploy_completed_at IS NOT NULL) AS six_hours_p95,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.day} AND d.status IN ('success', 'failed')) AS day_samples,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.day} AND d.status = 'success') AS day_good,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.day} AND d.status = 'success' AND d.deploy_completed_at IS NOT NULL AND EXTRACT(EPOCH FROM (d.deploy_completed_at - d.created_at)) * 1000 <= ${SLO_DEPLOYMENT_P95_THRESHOLD_MS}) AS day_latency_good,
                        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (d.deploy_completed_at - d.created_at)) * 1000) FILTER (WHERE d.created_at >= ${starts.day} AND d.status = 'success' AND d.deploy_completed_at IS NOT NULL) AS day_p95,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.month} AND d.status IN ('success', 'failed')) AS month_samples,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.month} AND d.status = 'success') AS month_good,
                        COUNT(*) FILTER (WHERE d.created_at >= ${starts.month} AND d.status = 'success' AND d.deploy_completed_at IS NOT NULL AND EXTRACT(EPOCH FROM (d.deploy_completed_at - d.created_at)) * 1000 <= ${SLO_DEPLOYMENT_P95_THRESHOLD_MS}) AS month_latency_good,
                        PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (d.deploy_completed_at - d.created_at)) * 1000) FILTER (WHERE d.created_at >= ${starts.month} AND d.status = 'success' AND d.deploy_completed_at IS NOT NULL) AS month_p95
                    FROM deployments d
                    JOIN services s ON s.id = d.service_id
                    JOIN projects p ON p.id = s.project_id
                    WHERE d.created_at >= ${starts.month}
                    GROUP BY p.id, p.name
                `)
                return (result.rows as Readonly<Record<string, unknown>>[]).map(
                    (row): RawProjectDeploymentSlo => ({
                        projectId: textOf(row.project_id),
                        projectName: textOf(row.project_name),
                        windows: sloWindowsOf(row),
                    })
                )
            })
        })
    }
}

export type PlatformMetricsRepositoryShape = {
    readonly deploymentsByStatus: () => Effect.Effect<
        RawDeploymentCounts,
        StorageFailure,
        DatabasePort
    >
    readonly recentDeployments: (
        limit: number
    ) => Effect.Effect<
        readonly RawRecentDeployment[],
        StorageFailure,
        DatabasePort
    >
    readonly queueCounts: () => Effect.Effect<
        RawQueueCounts,
        StorageFailure,
        DatabasePort
    >
    readonly inventoryCounts: () => Effect.Effect<
        RawInventoryCounts,
        StorageFailure,
        DatabasePort
    >
    readonly serviceProbeSlo: (
        now: Date
    ) => Effect.Effect<readonly RawServiceSlo[], StorageFailure, DatabasePort>
    readonly projectDeploymentSlo: (
        now: Date
    ) => Effect.Effect<
        readonly RawProjectDeploymentSlo[],
        StorageFailure,
        DatabasePort
    >
}

/** A `Context.Service`, so the composer yields it and a spec provides its own rows. */
export class PlatformMetricsRepository extends Context.Service<
    PlatformMetricsRepository,
    PlatformMetricsRepositoryShape
>()('bff/PlatformMetricsRepository') {
    static readonly live = PlatformMetricsRepositoryImpl
}
