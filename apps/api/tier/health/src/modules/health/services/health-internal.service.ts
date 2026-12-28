import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    healthInternalAnalyticsOutput,
    healthInternalHistoryOutput,
    healthInternalLatestOutput,
    healthInternalSloOutput,
} from '@deployer/health-contracts'
import {
    healthChecks,
    serviceHealthConfigs,
} from '@deployer/schema/global/health/health'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

import type z from 'zod/v4'

type HealthHistoryOutput = z.infer<typeof healthInternalHistoryOutput>
type HealthLatestOutput = z.infer<typeof healthInternalLatestOutput>
type HealthAnalyticsOutput = z.infer<typeof healthInternalAnalyticsOutput>
type HealthSloOutput = z.infer<typeof healthInternalSloOutput>

const DAY_MS = 24 * 60 * 60 * 1000
const WEEK_MS = 7 * DAY_MS
const MONTH_MS = 30 * DAY_MS

/** Bounded newest-first read; one extra row so the consumer can detect truncation. */
const HEALTH_HISTORY_LIMIT = 200

/** Peer read contracts cap every id list (and the active-service read) at this many rows. */
const PEER_IDS_MAX = 500

function chunksOf<T>(items: readonly T[], size: number): T[][] {
    const chunks: T[][] = []
    for (let index = 0; index < items.length; index += size) {
        chunks.push(items.slice(index, index + size))
    }
    return chunks
}

/**
 * SLO window tunables, mirrored from the BFF's `platform-metrics.model`.
 *
 * The contract package must not own tunables: an operator retunes the BFF's
 * objective without publishing a new contract. These copies stay in sync by
 * hand, like the SQL they parameterise.
 */
const SLO_ONE_HOUR_SECONDS = 60 * 60
const SLO_SIX_HOURS_SECONDS = 6 * 60 * 60
const SLO_ONE_DAY_SECONDS = 24 * 60 * 60
const SLO_SERVICE_LATENCY_THRESHOLD_MS = 1_000

/**
 * The pg driver answers `count(*)` and `percentile_cont` as strings, and a
 * missing aggregate as null. `Number(null)` is 0, which would turn "no samples"
 * into a real zero, so the null case stays explicit.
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
) {
    return {
        samples: numberOrZero(row[`${prefix}_samples`]),
        good: numberOrZero(row[`${prefix}_good`]),
        latencyGood: numberOrZero(row[`${prefix}_latency_good`]),
        p95Ms: percentileOrNull(row[`${prefix}_p95`]),
    }
}

function sloWindowsOf(row: Readonly<Record<string, unknown>>) {
    return {
        oneHour: sloWindowOf(row, 'one_hour'),
        sixHours: sloWindowOf(row, 'six_hours'),
        day: sloWindowOf(row, 'day'),
        month: sloWindowOf(row, 'month'),
    }
}

/** The four window starts, relative to the caller's clock. */
function sloWindowStarts(now: Date) {
    const ago = (seconds: number) => new Date(now.getTime() - seconds * 1_000)
    return {
        oneHour: ago(SLO_ONE_HOUR_SECONDS),
        sixHours: ago(SLO_SIX_HOURS_SECONDS),
        day: ago(SLO_ONE_DAY_SECONDS),
        month: ago(30 * SLO_ONE_DAY_SECONDS),
    }
}

const probeColumns = {
    checkedAt: healthChecks.checkedAt,
    status: healthChecks.status,
    message: healthChecks.message,
    details: healthChecks.details,
    responseTime: healthChecks.responseTime,
    environmentId: healthChecks.environmentId,
} as const

/**
 * The probe store, answered for its two peer consumers.
 *
 * ── WHY THESE READS LIVE HERE ───────────────────────────────────────────────
 * `health_checks` and `service_health_configs` are health-owned. The BFF's
 * Health tab and identity's analytics used to read them directly; these
 * procedures are the owner answering the same questions so a schema change is
 * one service's edit.
 *
 * ── WHY EVERY QUERY IS `storage(...)` ───────────────────────────────────────
 * A driver rejection becomes the typed `StorageFailure`, so the caller can mark
 * one block `notChecked` instead of failing the whole screen.
 */
export type HealthInternalServiceShape = {
    readonly history: (
        serviceId: string
    ) => Effect.Effect<HealthHistoryOutput, StorageFailure, DatabasePort>
    readonly latest: (
        serviceIds: readonly string[]
    ) => Effect.Effect<HealthLatestOutput, StorageFailure, DatabasePort>
    readonly analytics: (
        serviceIds: readonly string[],
        since: Date
    ) => Effect.Effect<
        HealthAnalyticsOutput,
        StorageFailure,
        DatabasePort
    >
    readonly slo: (
        now: Date
    ) => Effect.Effect<HealthSloOutput, StorageFailure, DatabasePort>
}

export class HealthInternalService extends Context.Service<
    HealthInternalService,
    HealthInternalServiceShape
>()('health/HealthInternalService') {
    static readonly live = class HealthInternalServiceImpl implements HealthInternalServiceShape {
        constructor(private readonly peer?: PeerReads) {}

        history(
            serviceId: string
        ): ReturnType<HealthInternalServiceShape['history']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const peer = yield* requirePeerReads(peerReads)
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const now = new Date()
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
                        ] = yield* Effect.all(
                            [
                                db
                                    .select(probeColumns)
                                    .from(healthChecks)
                                    .where(
                                        and(
                                            eq(
                                                healthChecks.serviceId,
                                                serviceId
                                            ),
                                            gte(
                                                healthChecks.checkedAt,
                                                dayStart
                                            )
                                        )
                                    )
                                    .orderBy(desc(healthChecks.checkedAt))
                                    .limit(HEALTH_HISTORY_LIMIT + 1),
                                countsSince(dayStart),
                                countsSince(weekStart),
                                countsSince(monthStart),
                                // A service that stopped being probed still reports when it
                                // was last seen: the latest probe has no age bound.
                                db
                                    .select(probeColumns)
                                    .from(healthChecks)
                                    .where(
                                        eq(healthChecks.serviceId, serviceId)
                                    )
                                    .orderBy(desc(healthChecks.checkedAt))
                                    .limit(1),
                                db
                                    .select({
                                        alertOnFailure:
                                            serviceHealthConfigs.alertOnFailure,
                                        alertWebhookUrl:
                                            serviceHealthConfigs.alertWebhookUrl,
                                        alertEmail:
                                            serviceHealthConfigs.alertEmail,
                                    })
                                    .from(serviceHealthConfigs)
                                    .where(
                                        eq(
                                            serviceHealthConfigs.serviceId,
                                            serviceId
                                        )
                                    )
                                    .limit(1),
                                // The alert state needs the newest failure in the 30-day window.
                                db
                                    .select({
                                        checkedAt: healthChecks.checkedAt,
                                    })
                                    .from(healthChecks)
                                    .where(
                                        and(
                                            eq(
                                                healthChecks.serviceId,
                                                serviceId
                                            ),
                                            eq(
                                                healthChecks.status,
                                                'unhealthy'
                                            ),
                                            gte(
                                                healthChecks.checkedAt,
                                                monthStart
                                            )
                                        )
                                    )
                                    .orderBy(desc(healthChecks.checkedAt))
                                    .limit(1),
                                // Per-environment aggregates: one row per environment and
                                // status, with the three windows as FILTER counts. The
                                // environment name is read from project by id below.
                                db
                                    .select({
                                        environmentId:
                                            healthChecks.environmentId,
                                        status: healthChecks.status,
                                        day: sql<number>`count(*) filter (where ${healthChecks.checkedAt} >= ${dayStart})`,
                                        week: sql<number>`count(*) filter (where ${healthChecks.checkedAt} >= ${weekStart})`,
                                        month: sql<number>`count(*) filter (where ${healthChecks.checkedAt} >= ${monthStart})`,
                                    })
                                    .from(healthChecks)
                                    .where(
                                        and(
                                            eq(
                                                healthChecks.serviceId,
                                                serviceId
                                            ),
                                            gte(
                                                healthChecks.checkedAt,
                                                monthStart
                                            ),
                                            isNotNull(
                                                healthChecks.environmentId
                                            )
                                        )
                                    )
                                    .groupBy(
                                        healthChecks.environmentId,
                                        healthChecks.status
                                    ),
                                // The newest probe of each environment. Attributed probes
                                // only: a null env is the service-wide series above.
                                db
                                    .selectDistinctOn(
                                        [healthChecks.environmentId],
                                        probeColumns
                                    )
                                    .from(healthChecks)
                                    .where(
                                        and(
                                            eq(
                                                healthChecks.serviceId,
                                                serviceId
                                            ),
                                            isNotNull(
                                                healthChecks.environmentId
                                            )
                                        )
                                    )
                                    .orderBy(
                                        healthChecks.environmentId,
                                        desc(healthChecks.checkedAt)
                                    )
                                    .limit(HEALTH_HISTORY_LIMIT),
                            ],
                            { concurrency: 'unbounded' }
                        )

                        const lastFailure = lastFailureRows[0]
                        let lastRecovery:
                            | { readonly checkedAt: Date }
                            | undefined
                        if (lastFailure !== undefined) {
                            // A recovery is the FIRST healthy sample after the failure.
                            const recoveryRows = yield* db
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

                        const environmentIds = [
                            ...new Set([
                                ...environmentCountRows.map(
                                    (row) => row.environmentId
                                ),
                                ...environmentLatestRows.map(
                                    (row) => row.environmentId
                                ),
                            ]),
                        ].filter(
                            (id): id is string => id !== null && id !== ''
                        )
                        const environmentNames = new Map<string, string>()
                        for (const ids of chunksOf(
                            environmentIds,
                            PEER_IDS_MAX
                        )) {
                            const { environments } = yield* peer.call(
                                'project',
                                projectInternalReadsContract,
                                (client) => client.environmentRefs({ ids })
                            )
                            for (const environment of environments) {
                                environmentNames.set(
                                    environment.id,
                                    environment.name
                                )
                            }
                        }

                        return {
                            history: historyRows,
                            day: dayCounts.map((row) => ({
                                status: row.status,
                                count: numberOrZero(row.count),
                            })),
                            week: weekCounts.map((row) => ({
                                status: row.status,
                                count: numberOrZero(row.count),
                            })),
                            month: monthCounts.map((row) => ({
                                status: row.status,
                                count: numberOrZero(row.count),
                            })),
                            latest: latestRows[0] ?? null,
                            config: configRows[0] ?? null,
                            lastFailureAt: lastFailure?.checkedAt ?? null,
                            lastRecoveryAt: lastRecovery?.checkedAt ?? null,
                            environments: environmentCountRows.flatMap((row) =>
                                row.environmentId === null
                                    ? []
                                    : [
                                          {
                                              environmentId: row.environmentId,
                                              environmentName:
                                                  environmentNames.get(
                                                      row.environmentId
                                                  ) ?? null,
                                              status: row.status,
                                              day: numberOrZero(row.day),
                                              week: numberOrZero(row.week),
                                              month: numberOrZero(row.month),
                                          },
                                      ]
                            ),
                            environmentLatest:
                                environmentLatestRows.flatMap((row) =>
                                    row.environmentId === null
                                        ? []
                                        : [
                                              {
                                                  environmentId:
                                                      row.environmentId,
                                                  environmentName:
                                                      environmentNames.get(
                                                          row.environmentId
                                                      ) ?? null,
                                                  checkedAt: row.checkedAt,
                                                  status: row.status,
                                                  message: row.message,
                                                  details: row.details,
                                                  responseTime: row.responseTime,
                                              },
                                          ]
                                ),
                        }
                    })
                )
            })
        }

        latest(
            serviceIds: readonly string[]
        ): ReturnType<HealthInternalServiceShape['latest']> {
            return Effect.gen(function* () {
                if (serviceIds.length === 0) return { rows: [] }
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .selectDistinctOn([healthChecks.serviceId], {
                            serviceId: healthChecks.serviceId,
                            status: healthChecks.status,
                            checkedAt: healthChecks.checkedAt,
                        })
                        .from(healthChecks)
                        .where(inArray(healthChecks.serviceId, [...serviceIds]))
                        .orderBy(
                            healthChecks.serviceId,
                            desc(healthChecks.checkedAt)
                        )
                )
                return { rows }
            })
        }

        analytics(
            serviceIds: readonly string[],
            since: Date
        ): ReturnType<HealthInternalServiceShape['analytics']> {
            return Effect.gen(function* () {
                if (serviceIds.length === 0) return { latest: [], stats: [] }
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [latestRows, statsRows] = yield* Effect.all(
                            [
                                db
                                    .selectDistinctOn(
                                        [healthChecks.serviceId],
                                        {
                                            serviceId: healthChecks.serviceId,
                                            status: healthChecks.status,
                                            message: healthChecks.message,
                                            checkedAt: healthChecks.checkedAt,
                                            responseTime:
                                                healthChecks.responseTime,
                                        }
                                    )
                                    .from(healthChecks)
                                    .where(
                                        inArray(healthChecks.serviceId, [
                                            ...serviceIds,
                                        ])
                                    )
                                    .orderBy(
                                        healthChecks.serviceId,
                                        desc(healthChecks.checkedAt)
                                    ),
                                db
                                    .select({
                                        serviceId: healthChecks.serviceId,
                                        status: healthChecks.status,
                                        count: count(),
                                    })
                                    .from(healthChecks)
                                    .where(
                                        and(
                                            inArray(healthChecks.serviceId, [
                                                ...serviceIds,
                                            ]),
                                            gte(healthChecks.checkedAt, since)
                                        )
                                    )
                                    .groupBy(
                                        healthChecks.serviceId,
                                        healthChecks.status
                                    ),
                            ],
                            { concurrency: 'unbounded' }
                        )
                        return {
                            latest: latestRows,
                            stats: statsRows.map((row) => ({
                                serviceId: row.serviceId,
                                status: row.status,
                                count: numberOrZero(row.count),
                            })),
                        }
                    })
                )
            })
        }

        /**
         * Service probes over the SLO windows, grouped by service.
         *
         * One scan answers every window: the `FILTER` clauses are the four
         * windows. A probe is a sample only when it answered `healthy` or
         * `unhealthy`; `starting` and `unknown` are not evidence either way.
         */
        slo(now: Date): ReturnType<HealthInternalServiceShape['slo']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const peer = yield* requirePeerReads(peerReads)
                const starts = sloWindowStarts(now)
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db.execute<
                            Record<string, unknown>
                        >(
                            sql`
                        SELECT
                            h.service_id AS service_id,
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
                        WHERE h.checked_at >= ${starts.month}
                        GROUP BY h.service_id
                    `,
                            'objects'
                        )
                        const serviceIds = [
                            ...new Set(
                                rows
                                    .map((row) => textOf(row.service_id))
                                    .filter((id) => id !== '')
                            ),
                        ]
                        const catalog = new Map<
                            string,
                            { readonly name: string; readonly projectId: string }
                        >()
                        for (const ids of chunksOf(serviceIds, PEER_IDS_MAX)) {
                            const { services } = yield* peer.call(
                                'project',
                                projectInternalReadsContract,
                                (client) => client.serviceCatalog({ ids })
                            )
                            for (const service of services) {
                                catalog.set(service.id, {
                                    name: service.name,
                                    projectId: service.projectId,
                                })
                            }
                        }
                        return {
                            rows: rows.flatMap((row) => {
                                const serviceId = textOf(row.service_id)
                                const service = catalog.get(serviceId)
                                if (service === undefined) return []
                                return [
                                    {
                                        serviceId,
                                        projectId: service.projectId,
                                        serviceName: service.name,
                                        windows: sloWindowsOf(row),
                                    },
                                ]
                            }),
                        }
                    })
                )
            })
        }
    }
}
