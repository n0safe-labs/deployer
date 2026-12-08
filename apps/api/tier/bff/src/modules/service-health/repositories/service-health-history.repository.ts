import { and, asc, count, desc, eq, gt, gte, isNotNull, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    healthChecks,
    serviceHealthConfigs,
} from '@deployer/nest-schema/global/health/health'
import { environments } from '@deployer/nest-schema/global/project/environment'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import {
    SERVICE_HEALTH_HISTORY_LIMIT,
    toServiceHealthAlerting,
    toServiceHealthEnvironments,
    toServiceHealthHistory,
    toServiceHealthLastProbe,
    toServiceHealthUptime,
    type ServiceHealthEnvironmentInput,
    type ServiceHealthHistorySnapshot,
    type ServiceHealthProbeRow,
    type ServiceHealthStatusCount,
} from '../service-health-history.model'

const DAY_MS = 24 * 60 * 60 * 1000
const WEEK_MS = 7 * DAY_MS
const MONTH_MS = 30 * DAY_MS

/**
 * The history read the Health tab composes.
 *
 * ── WHY THIS IS A REPOSITORY AND NOT A SERVICE CALL ─────────────────────────
 * The platform stores per-check results in its own tables; there is no service RPC
 * that returns a service's probe history. This is a deliberately narrow read: one
 * service, a bounded 24-hour window, three uptime counts and one config row.
 *
 * ── WHY EVERY QUERY IS `storage(...)` ───────────────────────────────────────
 * A Drizzle rejection is a typed `StorageFailure`, not a defect, so the service can
 * mark the history block `notChecked` instead of failing the whole Health tab. The
 * error stays in the typed channel for exactly that decision.
 *
 * ── WHY THE UPTIME WINDOWS ARE THREE AGGREGATES ─────────────────────────────
 * The screen shows day/week/month, and the counts must exclude `starting`/`unknown`
 * samples without loading every row. Grouping by status in the database keeps the read
 * bounded no matter how many probes the service accumulated.
 */
export type ServiceHealthHistoryReads = {
    readonly read: (
        serviceId: string,
        now?: Date
    ) => Effect.Effect<
        ServiceHealthHistorySnapshot,
        StorageFailure,
        DatabasePort
    >
}

type EnvironmentCountRow = {
    readonly environmentId: string | null
    readonly environmentName: string | null
    readonly status: ServiceHealthStatusCount['status']
    readonly day: number | string
    readonly week: number | string
    readonly month: number | string
}

type EnvironmentLatestRow = ServiceHealthProbeRow & {
    readonly environmentId: string | null
    readonly environmentName: string | null
}

/**
 * Fold the per-environment aggregate rows into one input per environment.
 *
 * The query returns one row per (environment, status); the screen wants one row
 * per environment with three status buckets. A null `environmentId` cannot be
 * an environment (the relation says so), so it is dropped here rather than
 * rendered as an unnamed row.
 */
function environmentInputsOf(
    counts: readonly EnvironmentCountRow[],
    latest: readonly EnvironmentLatestRow[]
): ServiceHealthEnvironmentInput[] {
    const buckets = new Map<string, ServiceHealthEnvironmentInput>()
    const bucketOf = (row: EnvironmentCountRow) => {
        const id = row.environmentId
        if (id === null) return null
        const existing = buckets.get(id)
        if (existing !== undefined) return existing
        const created: ServiceHealthEnvironmentInput = {
            environmentId: id,
            environment: row.environmentName,
            day: [],
            week: [],
            month: [],
            lastProbe: null,
        }
        buckets.set(id, created)
        return created
    }
    for (const row of counts) {
        const bucket = bucketOf(row)
        if (bucket === null) continue
        bucket.day.push({ status: row.status, count: Number(row.day) })
        bucket.week.push({ status: row.status, count: Number(row.week) })
        bucket.month.push({ status: row.status, count: Number(row.month) })
    }
    for (const row of latest) {
        if (row.environmentId === null) continue
        const bucket = buckets.get(row.environmentId)
        if (bucket === undefined) continue
        buckets.set(row.environmentId, { ...bucket, lastProbe: row })
    }
    return [...buckets.values()]
}

class ServiceHealthHistoryRepositoryImpl implements ServiceHealthHistoryReads {
    read(
        serviceId: string,
        now: Date = new Date()
    ): ReturnType<ServiceHealthHistoryReads['read']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async (db) => {
                const dayStart = new Date(now.getTime() - DAY_MS)
                const weekStart = new Date(now.getTime() - WEEK_MS)
                const monthStart = new Date(now.getTime() - MONTH_MS)

                const countsSince = (since: Date) =>
                    db
                        .select({
                            status: healthChecks.status,
                            count: count(),
                        })
                        .from(healthChecks)
                        .where(
                            and(
                                eq(healthChecks.serviceId, serviceId),
                                gte(healthChecks.checkedAt, since)
                            )
                        )
                        .groupBy(healthChecks.status)

                const probeColumns = {
                    checkedAt: healthChecks.checkedAt,
                    status: healthChecks.status,
                    message: healthChecks.message,
                    details: healthChecks.details,
                    responseTime: healthChecks.responseTime,
                    environmentId: healthChecks.environmentId,
                } as const

                const [
                    historyRows,
                    dayCounts,
                    weekCounts,
                    monthCounts,
                    latestRows,
                    configRows,
                    lastFailureRows,
                    environmentCountRows,
                    environmentLatestRows,
                ] = await Promise.all([
                    db
                        .select(probeColumns)
                        .from(healthChecks)
                        .where(
                            and(
                                eq(healthChecks.serviceId, serviceId),
                                gte(healthChecks.checkedAt, dayStart)
                            )
                        )
                        .orderBy(desc(healthChecks.checkedAt))
                        .limit(SERVICE_HEALTH_HISTORY_LIMIT + 1),
                    countsSince(dayStart),
                    countsSince(weekStart),
                    countsSince(monthStart),
                    // The latest probe has no age bound: a service that stopped being probed
                    // still reports when it was last seen.
                    db
                        .select(probeColumns)
                        .from(healthChecks)
                        .where(eq(healthChecks.serviceId, serviceId))
                        .orderBy(desc(healthChecks.checkedAt))
                        .limit(1),
                    db
                        .select({
                            alertOnFailure: serviceHealthConfigs.alertOnFailure,
                            alertWebhookUrl:
                                serviceHealthConfigs.alertWebhookUrl,
                            alertEmail: serviceHealthConfigs.alertEmail,
                        })
                        .from(serviceHealthConfigs)
                        .where(eq(serviceHealthConfigs.serviceId, serviceId))
                        .limit(1),
                    // The alert state needs the newest failure in the same 30-day window.
                    db
                        .select({ checkedAt: healthChecks.checkedAt })
                        .from(healthChecks)
                        .where(
                            and(
                                eq(healthChecks.serviceId, serviceId),
                                eq(healthChecks.status, 'unhealthy'),
                                gte(healthChecks.checkedAt, monthStart)
                            )
                        )
                        .orderBy(desc(healthChecks.checkedAt))
                        .limit(1),
                    // Per-environment aggregates: one row per environment and status, with
                    // the three windows as FILTER counts so the read is one group-by.
                    db
                        .select({
                            environmentId: healthChecks.environmentId,
                            environmentName: environments.name,
                            status: healthChecks.status,
                            day: sql<number>`count(*) filter (where ${healthChecks.checkedAt} >= ${dayStart})`,
                            week: sql<number>`count(*) filter (where ${healthChecks.checkedAt} >= ${weekStart})`,
                            month: sql<number>`count(*) filter (where ${healthChecks.checkedAt} >= ${monthStart})`,
                        })
                        .from(healthChecks)
                        .leftJoin(
                            environments,
                            eq(environments.id, healthChecks.environmentId)
                        )
                        .where(
                            and(
                                eq(healthChecks.serviceId, serviceId),
                                gte(healthChecks.checkedAt, monthStart),
                                isNotNull(healthChecks.environmentId)
                            )
                        )
                        .groupBy(
                            healthChecks.environmentId,
                            environments.name,
                            healthChecks.status
                        ),
                    // The newest probe of each environment, so a per-env row can say when
                    // it was last observed. Attributed probes only: a null env is the
                    // service-wide series above, not an environment.
                    db
                        .selectDistinctOn([healthChecks.environmentId], {
                            environmentId: healthChecks.environmentId,
                            environmentName: environments.name,
                            checkedAt: healthChecks.checkedAt,
                            status: healthChecks.status,
                            message: healthChecks.message,
                            details: healthChecks.details,
                            responseTime: healthChecks.responseTime,
                        })
                        .from(healthChecks)
                        .leftJoin(
                            environments,
                            eq(environments.id, healthChecks.environmentId)
                        )
                        .where(
                            and(
                                eq(healthChecks.serviceId, serviceId),
                                isNotNull(healthChecks.environmentId)
                            )
                        )
                        .orderBy(
                            healthChecks.environmentId,
                            desc(healthChecks.checkedAt)
                        )
                        .limit(SERVICE_HEALTH_HISTORY_LIMIT),
                ])

                const lastFailure = lastFailureRows[0]
                let lastRecovery: { readonly checkedAt: Date } | undefined
                if (lastFailure !== undefined) {
                    // A recovery is the FIRST healthy sample after the failure, not the newest.
                    const recoveryRows = await db
                        .select({ checkedAt: healthChecks.checkedAt })
                        .from(healthChecks)
                        .where(
                            and(
                                eq(healthChecks.serviceId, serviceId),
                                eq(healthChecks.status, 'healthy'),
                                gt(
                                    healthChecks.checkedAt,
                                    lastFailure.checkedAt
                                )
                            )
                        )
                        .orderBy(asc(healthChecks.checkedAt))
                        .limit(1)
                    lastRecovery = recoveryRows[0]
                }

                const latest = latestRows[0]
                const environmentInputs = environmentInputsOf(
                    environmentCountRows,
                    environmentLatestRows
                )
                return {
                    history: toServiceHealthHistory(historyRows),
                    uptime: toServiceHealthUptime(
                        dayCounts,
                        weekCounts,
                        monthCounts
                    ),
                    lastProbe:
                        latest === undefined
                            ? null
                            : toServiceHealthLastProbe(latest),
                    alerting: toServiceHealthAlerting(
                        configRows[0] ?? null,
                        lastFailure?.checkedAt ?? null,
                        lastRecovery?.checkedAt ?? null
                    ),
                    environments:
                        toServiceHealthEnvironments(environmentInputs),
                }
            })
        })
    }
}

export class ServiceHealthHistoryRepository extends Context.Service<
    ServiceHealthHistoryRepository,
    ServiceHealthHistoryReads
>()('bff/ServiceHealthHistoryRepository') {
    static readonly live = ServiceHealthHistoryRepositoryImpl
}
