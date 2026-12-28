import {
    and,
    asc,
    count,
    desc,
    eq,
    inArray,
    lt,
    ne,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { healthInternalContract } from '@deployer/health-contracts'
import { analyticsReports } from '@deployer/schema/global/identity/analytics'
import { analyticsReportConfigs } from '@deployer/schema/global/identity/analytics'
import { analyticsReportDeliveries } from '@deployer/schema/global/identity/report-delivery'
import { healthInternalToken } from '@deployer/shared/core/authz/health-internal-token'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
    runtimeInternalReadsContract,
} from '@deployer/shared/core/modules/peer-reads/index'
import { ServiceClients } from '@deployer/shared/server'

import { AnalyticsRepositoryFailure } from '../analytics.failures'

/**
 * One deployment, reduced to what metrics need.
 *
 * Deliberately not the whole row: analytics reads deployments to COUNT and TIME them,
 * and carrying fields it never uses would mean a schema change here for a column no
 * metric displays.
 */
export type DeploymentRow = {
    readonly id: string
    readonly serviceId: string
    readonly status: string
    readonly createdAt: Date
    readonly deployCompletedAt: Date | null
    readonly errorMessage: string | null
}

/** One rollback, timed by when it started. */
export type RollbackRow = {
    readonly deploymentId: string
    readonly status: string
    readonly createdAt: Date
}

/** The identity of a service, for joining metric rows back to a name. */
export type ServiceRow = {
    readonly id: string
    readonly name: string
    readonly projectId: string
}

/** The latest stored probe for a service. */
export type HealthCheckRow = {
    readonly status: string
    readonly message: string
    readonly checkedAt: Date
    readonly responseTime: number | null
}

/** Probe counts inside the uptime window. */
export type HealthCheckStats = {
    readonly total: number
    readonly healthy: number
}

/** The report statuses and formats the columns accept. */
export type ReportStatus = 'pending' | 'generating' | 'completed' | 'failed'
export type ReportFormat = 'json' | 'pdf' | 'csv'
export type ReportSchedule = 'none' | 'daily' | 'weekly' | 'monthly'

/** A persisted report, as the contract declares it. */
export type ReportRow = {
    readonly id: string
    readonly name: string
    readonly status: string
    readonly generatedAt: Date | null
    readonly periodStart: Date
    readonly periodEnd: Date
    readonly format: string
    readonly sizeBytes: number
    readonly content: unknown
    readonly sections: string[]
    readonly errorMessage: string | null
    readonly configId: string | null
}

/** A stored report definition. */
export type ReportConfigRow = {
    readonly id: string
    readonly name: string
    readonly description: string | null
    readonly metrics: string[]
    readonly schedule: string
    readonly format: string
    readonly recipients: string[]
    readonly createdAt: Date
    readonly updatedAt: Date
}

/** One scheduled delivery, as the ledger records it. */
export type ReportDeliveryRow = {
    readonly id: string
    readonly configId: string
    readonly reportId: string | null
    readonly status: 'claimed' | 'delivered' | 'failed'
    readonly periodStart: Date
    readonly periodEnd: Date
    readonly recipients: string[]
    readonly format: string
    readonly sizeBytes: number
    readonly attempts: number
    readonly errorMessage: string | null
    readonly deliveredAt: Date | null
    readonly createdAt: Date
}

/**
 * Analytics data access — real sources only.
 *
 * ── WHAT THIS DELIBERATELY DOES NOT QUERY ───────────────────────────────────
 * Three of the metrics this service exposes (application request counts, database
 * query statistics, API usage) have NO connected telemetry source. There is no table
 * to read them from, and this repository does not invent one — the service returns an
 * honest empty payload with `dataSource: "unavailable"` instead, because a chart of
 * fabricated numbers is a lie somebody will act on.
 *
 * ── WHY IT READS TABLES OTHER SERVICES ALSO OWN ─────────────────────────────
 * `deployments` belongs to runtime, `services`/`projects` to project. Analytics only
 * READS them, which is exactly what the ownership registry in `@deployer/schema`
 * records: one writer, and readers who must not mutate. Reporting is inherently a
 * read-across concern, so the alternative — asking runtime for every deployment one
 * HTTP call at a time — would turn one dashboard into hundreds of round trips.
 */

/** The repository contract: every query, each an Effect over the global database. */
export type AnalyticsRepositoryShape = {
    readonly deploymentsInRange: (
        start: Date,
        end: Date,
        serviceIds?: string[]
    ) => Effect.Effect<
        DeploymentRow[],
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly rollbacksInRange: (
        start: Date,
        end: Date
    ) => Effect.Effect<RollbackRow[], AnalyticsRepositoryFailure, DatabasePort>
    readonly serviceRows: (
        serviceNames?: string[]
    ) => Effect.Effect<ServiceRow[], AnalyticsRepositoryFailure, DatabasePort>
    readonly latestDeploymentPerService: (
        serviceIds: string[]
    ) => Effect.Effect<
        Map<string, DeploymentRow>,
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly projectNamesByIds: (
        ids: string[]
    ) => Effect.Effect<
        Map<string, string>,
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly serviceCountsByProjects: (
        projectIds: string[]
    ) => Effect.Effect<
        Map<string, number>,
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly insertReport: (input: {
        name: string
        format: ReportFormat
        periodStart: Date
        periodEnd: Date
        sections: string[]
        content: unknown
        sizeBytes: number
        status: ReportStatus
        errorMessage?: string | null
        /** Set when a schedule produced the report, so the ledger can link it. */
        configId?: string | null
    }) => Effect.Effect<ReportRow, AnalyticsRepositoryFailure, DatabasePort>
    readonly findReport: (
        id: string
    ) => Effect.Effect<
        ReportRow | null,
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly listReports: (
        limit: number,
        offset: number,
        status?: ReportStatus
    ) => Effect.Effect<
        { data: ReportRow[]; total: number },
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly deleteReport: (
        id: string
    ) => Effect.Effect<boolean, AnalyticsRepositoryFailure, DatabasePort>
    readonly insertReportConfig: (input: {
        name: string
        description?: string | null
        metrics: string[]
        schedule: ReportSchedule
        recipients: string[]
        format?: 'csv' | 'pdf' | 'json'
    }) => Effect.Effect<
        ReportConfigRow,
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly listReportConfigs: (
        limit: number,
        offset: number
    ) => Effect.Effect<
        { data: ReportConfigRow[]; total: number },
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly listScheduledReportConfigs: () => Effect.Effect<
        ReportConfigRow[],
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly latestDeliveries: (
        configIds: readonly string[]
    ) => Effect.Effect<
        ReadonlyMap<string, ReportDeliveryRow>,
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly latestDelivery: (
        configId: string
    ) => Effect.Effect<
        ReportDeliveryRow | null,
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly insertDelivery: (input: {
        configId: string
        reportId: string | null
        status: 'claimed' | 'delivered' | 'failed'
        periodStart: Date
        periodEnd: Date
        recipients: string[]
        format: string
        sizeBytes: number
        attempts?: number
        errorMessage?: string | null
    }) => Effect.Effect<
        ReportDeliveryRow | null,
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly completeDelivery: (
        id: string,
        result: {
            status: 'delivered' | 'failed'
            reportId: string | null
            sizeBytes: number
            attempts: number
            errorMessage: string | null
        }
    ) => Effect.Effect<
        ReportDeliveryRow | null,
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly deleteStaleClaims: (
        before: Date
    ) => Effect.Effect<number, AnalyticsRepositoryFailure, DatabasePort>
    readonly updateReportRendering: (
        id: string,
        format: 'json' | 'csv' | 'pdf',
        sizeBytes: number
    ) => Effect.Effect<void, AnalyticsRepositoryFailure, DatabasePort>
    readonly updateReportConfig: (
        id: string,
        updates: {
            name?: string
            description?: string | null
            metrics?: string[]
            schedule?: ReportSchedule
            recipients?: string[]
            format?: 'csv' | 'pdf' | 'json'
        }
    ) => Effect.Effect<
        ReportConfigRow | null,
        AnalyticsRepositoryFailure,
        DatabasePort
    >
    readonly deleteReportConfig: (
        id: string
    ) => Effect.Effect<boolean, AnalyticsRepositoryFailure, DatabasePort>
    readonly latestHealthCheckPerService: (
        serviceIds: string[]
    ) => Effect.Effect<
        Map<string, HealthCheckRow>,
        AnalyticsRepositoryFailure,
        ServiceClients | PlatformSecret
    >
    readonly healthCheckStatsSince: (
        serviceIds: string[],
        since: Date
    ) => Effect.Effect<
        Map<string, HealthCheckStats>,
        AnalyticsRepositoryFailure,
        ServiceClients | PlatformSecret
    >
}

/**
 * Tag and implementation together: the tag is the contract, `live` the Drizzle implementation.
 *
 * The database is yielded when a method runs, so the module provides this with `useClass` and a spec
 * substitutes the port with `Effect.provideService`. Each method runs its query builder inside
 * `storage(...)` over the connection it just opened, mapping storage failures to
 * `AnalyticsRepositoryFailure` so driver errors become typed errors rather than defects.
 */
export class AnalyticsRepository extends Context.Service<
    AnalyticsRepository,
    AnalyticsRepositoryShape
>()('identity/AnalyticsRepository') {
    static readonly live = class AnalyticsRepositoryImpl implements AnalyticsRepositoryShape {
        constructor(private readonly peer?: PeerReads) {}

        /** Deployments created inside the window, optionally scoped to services. */
        deploymentsInRange(
            start: Date,
            end: Date,
            serviceIds?: string[]
        ): ReturnType<AnalyticsRepositoryShape['deploymentsInRange']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { rows } = yield* peer.call(
                    'runtime',
                    runtimeInternalReadsContract,
                    (client) =>
                        client.deploymentsInRange({
                            start,
                            end,
                            ...(serviceIds === undefined
                                ? {}
                                : { serviceIds }),
                        })
                )
                return rows.map(toDeployment)
            }).pipe(
                Effect.mapError(
                    (cause) => new AnalyticsRepositoryFailure({ cause })
                )
            )
        }

        /**
         * Rollbacks recorded inside the window.
         *
         * Timed by `startedAt` with a fallback to `completedAt`: the column is nullable
         * because a rollback is written when it begins and completed later, so a row read
         * mid-flight has no completion time. Falling back keeps an in-progress rollback in
         * the count rather than dropping it from the bucket it belongs to.
         */
        rollbacksInRange(
            start: Date,
            end: Date
        ): ReturnType<AnalyticsRepositoryShape['rollbacksInRange']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { rows } = yield* peer.call(
                    'runtime',
                    runtimeInternalReadsContract,
                    (client) => client.rollbacksInRange({ start, end })
                )
                return rows.map((row) => ({
                    deploymentId: row.fromDeploymentId,
                    status: row.status,
                    createdAt: toDate(
                        row.startedAt ?? row.completedAt ?? new Date(0)
                    ),
                }))
            }).pipe(
                Effect.mapError(
                    (cause) => new AnalyticsRepositoryFailure({ cause })
                )
            )
        }

        /** Service identities, optionally narrowed to a set of names. */
        serviceRows(
            serviceNames?: string[]
        ): ReturnType<AnalyticsRepositoryShape['serviceRows']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.serviceCatalog({ limit: 2000 })
                )
                const names =
                    serviceNames !== undefined && serviceNames.length > 0
                        ? new Set(serviceNames)
                        : null
                return services
                    .filter(
                        (row) => names === null || names.has(row.name)
                    )
                    .map((row) => ({
                        id: row.id,
                        name: row.name,
                        projectId: row.projectId,
                    }))
            }).pipe(
                Effect.mapError(
                    (cause) => new AnalyticsRepositoryFailure({ cause })
                )
            )
        }

        /**
         * The most recent deployment per service.
         *
         * ── WHY ONE QUERY AND NOT ONE PER SERVICE ───────────────────────────────
         * A dashboard shows every service, so a per-service lookup is a classic N+1: 200
         * services becomes 200 round trips for one screen. This reads once and reduces in
         * memory, so the cost is bounded by the number of deployments rather than by a round
         * trip per service.
         *
         * No time window on purpose: the question is "what is this service's LATEST
         * deployment", which has no natural window. Narrowing it would report `unknown` for
         * any service that has not deployed recently — exactly the service an operator is
         * looking for.
         */
        latestDeploymentPerService(
            serviceIds: string[]
        ): ReturnType<AnalyticsRepositoryShape['latestDeploymentPerService']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                if (serviceIds.length === 0) {
                    return new Map<string, DeploymentRow>()
                }
                const { rows } = yield* peer.call(
                    'runtime',
                    runtimeInternalReadsContract,
                    (client) =>
                        client.latestDeploymentsByService({ serviceIds })
                )
                return new Map(
                    rows.map((row) => [row.serviceId, toDeployment(row)])
                )
            }).pipe(
                Effect.mapError(
                    (cause) => new AnalyticsRepositoryFailure({ cause })
                )
            )
        }

        /** Project names for a set of ids, so a summary can show them. */
        projectNamesByIds(
            ids: string[]
        ): ReturnType<AnalyticsRepositoryShape['projectNamesByIds']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                if (ids.length === 0) return new Map<string, string>()
                const { projects } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.projectRefs({ ids })
                )
                return new Map(projects.map((row) => [row.id, row.name]))
            }).pipe(
                Effect.mapError(
                    (cause) => new AnalyticsRepositoryFailure({ cause })
                )
            )
        }

        /**
         * How many services each project has.
         */
        serviceCountsByProjects(
            projectIds: string[]
        ): ReturnType<AnalyticsRepositoryShape['serviceCountsByProjects']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                if (projectIds.length === 0) {
                    return new Map<string, number>()
                }
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.serviceCatalog({ limit: 2000 })
                )
                const wanted = new Set(projectIds)
                const counts = new Map<string, number>()
                for (const row of services) {
                    if (!wanted.has(row.projectId)) continue
                    counts.set(
                        row.projectId,
                        (counts.get(row.projectId) ?? 0) + 1
                    )
                }
                return counts
            }).pipe(
                Effect.mapError(
                    (cause) => new AnalyticsRepositoryFailure({ cause })
                )
            )
        }

        // ─── Reports ────────────────────────────────────────────────────────────

        /**
         * Persist a generated report.
         *
         * ── WHY `id` IS NOT SUPPLIED ────────────────────────────────────────────
         * The column is `uuid().primaryKey().defaultRandom()`, so the DATABASE owns the id.
         * Generating one here would be a second source of truth for identity, and it would
         * disagree with the column's default rather than replace it.
         */
        insertReport(
            input: Parameters<AnalyticsRepositoryShape['insertReport']>[0]
        ): ReturnType<AnalyticsRepositoryShape['insertReport']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .insert(analyticsReports)
                            .values({
                                name: input.name,
                                format: input.format,
                                configId: input.configId ?? null,
                                periodStart: input.periodStart,
                                periodEnd: input.periodEnd,
                                sections: input.sections,
                                content: input.content,
                                sizeBytes: input.sizeBytes,
                                status: input.status,
                                errorMessage: input.errorMessage ?? null,
                                // Set only when the report is actually complete: the column is nullable
                                // because a pending/failed row has no generation time, and stamping one would
                                // make a failed report look finished to anything ordering by it.
                                generatedAt:
                                    input.status === 'completed'
                                        ? new Date()
                                        : null,
                            })
                            .returning()

                        const row = rows[0]
                        if (row === undefined) {
                            // `returning()` on a successful insert always yields a row; its absence is a
                            // driver-contract violation, not a user error.
                            return yield* Effect.fail(
                                new Error(
                                    'insert into analytics_reports returned no row'
                                )
                            )
                        }
                        return toReport(row)
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        findReport(
            id: string
        ): ReturnType<AnalyticsRepositoryShape['findReport']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(analyticsReports)
                            .where(eq(analyticsReports.id, id))
                            .limit(1)
                        const row = rows[0]
                        return row === undefined ? null : toReport(row)
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        /**
         * A page of reports, optionally filtered by status.
         *
         * ── WHY `status` IS THE ENUM UNION AND NOT `string` ─────────────────────────
         * `analytics_reports.status` is a Postgres ENUM column. `eq(column, "some string")`
         * does not type-check against it, and the failure names the COLUMN with an
         * unhelpful `not assignable to parameter of type 'never'` — nothing about the actual
         * problem, which is that the value is not a member of the enum. Declaring the union
         * makes the constraint visible at the signature.
         */
        listReports(
            limit: number,
            offset: number,
            status?: ReportStatus
        ): ReturnType<AnalyticsRepositoryShape['listReports']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const where =
                            status === undefined
                                ? undefined
                                : eq(analyticsReports.status, status)
                        const [rows, totals] = yield* Effect.all([
                            db
                                .select()
                                .from(analyticsReports)
                                .where(where)
                                .orderBy(desc(analyticsReports.createdAt))
                                .limit(limit)
                                .offset(offset),
                            db
                                .select({ value: count() })
                                .from(analyticsReports)
                                .where(where),
                        ])
                        return {
                            data: rows.map(toReport),
                            total: totals[0]?.value ?? 0,
                        }
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        /** Delete a report, reporting whether anything was removed. */
        deleteReport(
            id: string
        ): ReturnType<AnalyticsRepositoryShape['deleteReport']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .delete(analyticsReports)
                            .where(eq(analyticsReports.id, id))
                            .returning({ id: analyticsReports.id })
                        return rows.length > 0
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        insertReportConfig(
            input: Parameters<AnalyticsRepositoryShape['insertReportConfig']>[0]
        ): ReturnType<AnalyticsRepositoryShape['insertReportConfig']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .insert(analyticsReportConfigs)
                            .values({
                                name: input.name,
                                description: input.description ?? null,
                                metrics: input.metrics,
                                schedule: input.schedule,
                                recipients: input.recipients,
                                format: input.format ?? 'csv',
                            })
                            .returning()

                        const row = rows[0]
                        if (row === undefined)
                            return yield* Effect.fail(
                                new Error(
                                    'insert into analytics_report_configs returned no row'
                                )
                            )
                        return toReportConfig(row)
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        listReportConfigs(
            limit: number,
            offset: number
        ): ReturnType<AnalyticsRepositoryShape['listReportConfigs']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [rows, totals] = yield* Effect.all([
                            db
                                .select()
                                .from(analyticsReportConfigs)
                                .orderBy(
                                    desc(analyticsReportConfigs.createdAt)
                                )
                                .limit(limit)
                                .offset(offset),
                            db
                                .select({ value: count() })
                                .from(analyticsReportConfigs),
                        ])
                        return {
                            data: rows.map(toReportConfig),
                            total: totals[0]?.value ?? 0,
                        }
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        /** Every configuration whose schedule is not paused; the worker decides due-ness. */
        listScheduledReportConfigs(): ReturnType<
            AnalyticsRepositoryShape['listScheduledReportConfigs']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(analyticsReportConfigs)
                            .where(
                                ne(analyticsReportConfigs.schedule, 'none')
                            )
                            .orderBy(asc(analyticsReportConfigs.createdAt))
                        return rows.map(toReportConfig)
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        /** The newest delivery per configuration, for the schedule list and the worker's due check. */
        latestDeliveries(
            configIds: readonly string[]
        ): ReturnType<AnalyticsRepositoryShape['latestDeliveries']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                if (configIds.length === 0) {
                    return new Map<string, ReportDeliveryRow>()
                }
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(analyticsReportDeliveries)
                            .where(
                                inArray(analyticsReportDeliveries.configId, [
                                    ...configIds,
                                ])
                            )
                            .orderBy(
                                desc(analyticsReportDeliveries.createdAt)
                            )
                        const latest = new Map<string, ReportDeliveryRow>()
                        for (const row of rows) {
                            if (!latest.has(row.configId))
                                latest.set(row.configId, toDelivery(row))
                        }
                        return latest
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        /** The newest delivery of one configuration, or null when it never ran. */
        latestDelivery(
            configId: string
        ): ReturnType<AnalyticsRepositoryShape['latestDelivery']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(analyticsReportDeliveries)
                            .where(
                                eq(
                                    analyticsReportDeliveries.configId,
                                    configId
                                )
                            )
                            .orderBy(
                                desc(analyticsReportDeliveries.createdAt)
                            )
                            .limit(1)
                        const row = rows[0]
                        return row === undefined ? null : toDelivery(row)
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        /**
         * Record one delivery attempt.
         *
         * The unique `(config_id, period_start)` index makes this the idempotency gate:
         * a second worker tick for the same period inserts nothing and gets `null`, so
         * the caller knows not to send the mail twice.
         */
        insertDelivery(
            input: Parameters<AnalyticsRepositoryShape['insertDelivery']>[0]
        ): ReturnType<AnalyticsRepositoryShape['insertDelivery']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .insert(analyticsReportDeliveries)
                            .values({
                                configId: input.configId,
                                reportId: input.reportId,
                                status: input.status,
                                periodStart: input.periodStart,
                                periodEnd: input.periodEnd,
                                recipients: input.recipients,
                                format: input.format,
                                sizeBytes: input.sizeBytes,
                                attempts: input.attempts ?? 1,
                                errorMessage: input.errorMessage ?? null,
                                deliveredAt:
                                    input.status === 'delivered'
                                        ? new Date()
                                        : null,
                            })
                            .onConflictDoNothing({
                                target: [
                                    analyticsReportDeliveries.configId,
                                    analyticsReportDeliveries.periodStart,
                                ],
                            })
                            .returning()
                        const row = rows[0]
                        return row === undefined ? null : toDelivery(row)
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        /** Close a claimed delivery with its outcome. A missing id means nothing to update. */
        completeDelivery(
            id: string,
            result: Parameters<AnalyticsRepositoryShape['completeDelivery']>[1]
        ): ReturnType<AnalyticsRepositoryShape['completeDelivery']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .update(analyticsReportDeliveries)
                            .set({
                                status: result.status,
                                reportId: result.reportId,
                                sizeBytes: result.sizeBytes,
                                attempts: result.attempts,
                                errorMessage: result.errorMessage,
                                deliveredAt:
                                    result.status === 'delivered'
                                        ? new Date()
                                        : null,
                            })
                            .where(eq(analyticsReportDeliveries.id, id))
                            .returning()
                        const row = rows[0]
                        return row === undefined ? null : toDelivery(row)
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        /**
         * Drop claims a crashed worker never closed, so the period is not blocked forever.
         *
         * The unique index is the idempotency gate; deleting a stale claim is the one way
         * to make a period retryable again, and it is bounded by the age check.
         */
        deleteStaleClaims(
            before: Date
        ): ReturnType<AnalyticsRepositoryShape['deleteStaleClaims']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .delete(analyticsReportDeliveries)
                            .where(
                                and(
                                    eq(
                                        analyticsReportDeliveries.status,
                                        'claimed'
                                    ),
                                    lt(
                                        analyticsReportDeliveries.createdAt,
                                        before
                                    )
                                )
                            )
                            .returning({
                                id: analyticsReportDeliveries.id,
                            })
                        return rows.length
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        /** Stamp the rendered format/size on a generated report row. */
        updateReportRendering(
            id: string,
            format: 'json' | 'csv' | 'pdf',
            sizeBytes: number
        ): ReturnType<AnalyticsRepositoryShape['updateReportRendering']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        yield* db
                            .update(analyticsReports)
                            .set({ format, sizeBytes })
                            .where(eq(analyticsReports.id, id))
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        /**
         * Update a stored config.
         *
         * Every field is optional and only the supplied ones are written, so a caller
         * changing the schedule cannot blank the metrics by omitting them — the usual
         * read-modify-write hazard with a PUT-shaped endpoint.
         */
        updateReportConfig(
            id: string,
            updates: Parameters<
                AnalyticsRepositoryShape['updateReportConfig']
            >[1]
        ): ReturnType<AnalyticsRepositoryShape['updateReportConfig']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .update(analyticsReportConfigs)
                            .set({
                                ...(updates.name === undefined
                                    ? {}
                                    : { name: updates.name }),
                                ...(updates.description === undefined
                                    ? {}
                                    : { description: updates.description }),
                                ...(updates.metrics === undefined
                                    ? {}
                                    : { metrics: updates.metrics }),
                                ...(updates.schedule === undefined
                                    ? {}
                                    : { schedule: updates.schedule }),
                                ...(updates.recipients === undefined
                                    ? {}
                                    : { recipients: updates.recipients }),
                                ...(updates.format === undefined
                                    ? {}
                                    : { format: updates.format }),
                                updatedAt: new Date(),
                            })
                            .where(eq(analyticsReportConfigs.id, id))
                            .returning()
                        const row = rows[0]
                        return row === undefined
                            ? null
                            : toReportConfig(row)
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        deleteReportConfig(
            id: string
        ): ReturnType<AnalyticsRepositoryShape['deleteReportConfig']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .delete(analyticsReportConfigs)
                            .where(eq(analyticsReportConfigs.id, id))
                            .returning({ id: analyticsReportConfigs.id })
                        return rows.length > 0
                    })
                ).pipe(
                    Effect.mapError(
                        (cause) => new AnalyticsRepositoryFailure({ cause })
                    )
                )
            })
        }

        /**
         * The latest probe per service, read through health's internal contract.
         *
         * No lower bound: "latest" means when the service was last probed, however long ago.
         */
        latestHealthCheckPerService(
            serviceIds: string[]
        ): ReturnType<
            AnalyticsRepositoryShape['latestHealthCheckPerService']
        > {
            return Effect.gen(function* () {
                if (serviceIds.length === 0) {
                    return new Map<string, HealthCheckRow>()
                }
                const token = yield* healthInternalToken({
                    source: 'svc-identity',
                })
                const clients = yield* ServiceClients
                const { latest } = yield* clients
                    .systemActorEffectFor(
                        'health',
                        healthInternalContract,
                        token
                    )
                    .analytics({
                        serviceIds,
                        since: new Date(0),
                    })
                const rows = new Map<string, HealthCheckRow>()
                for (const row of latest) {
                    rows.set(row.serviceId, {
                        status: row.status,
                        message: row.message,
                        checkedAt: toDate(row.checkedAt),
                        responseTime: row.responseTime,
                    })
                }
                return rows
            }).pipe(
                Effect.mapError(
                    (cause) => new AnalyticsRepositoryFailure({ cause })
                )
            )
        }

        /** Probe totals per service in a window, folded from the status buckets. */
        healthCheckStatsSince(
            serviceIds: string[],
            since: Date
        ): ReturnType<AnalyticsRepositoryShape['healthCheckStatsSince']> {
            return Effect.gen(function* () {
                if (serviceIds.length === 0) {
                    return new Map<string, HealthCheckStats>()
                }
                const token = yield* healthInternalToken({
                    source: 'svc-identity',
                })
                const clients = yield* ServiceClients
                const { stats: buckets } = yield* clients
                    .systemActorEffectFor(
                        'health',
                        healthInternalContract,
                        token
                    )
                    .analytics({ serviceIds, since })
                const stats = new Map<string, HealthCheckStats>()
                for (const row of buckets) {
                    const current = stats.get(row.serviceId) ?? {
                        total: 0,
                        healthy: 0,
                    }
                    stats.set(row.serviceId, {
                        total: current.total + row.count,
                        healthy:
                            current.healthy +
                            (row.status === 'healthy' ? row.count : 0),
                    })
                }
                return stats
            }).pipe(
                Effect.mapError(
                    (cause) => new AnalyticsRepositoryFailure({ cause })
                )
            )
        }
    }
}

/**
 * Coerce a value the driver may hand back as either a `Date` or an ISO string.
 *
 * ── WHY THIS IS AT THE READ BOUNDARY AND NOT SCATTERED ──────────────────────
 * The column type says `timestamp`, but what arrives depends on the driver and the
 * codec configuration — a `Date` with one, a string with another. Every duration and
 * bucket calculation calls `.getTime()`, so a string here becomes
 * `getTime is not a function` deep inside a metric, far from the cause. Coercing once,
 * here, means the rest of the module can assume a real `Date`.
 */
function toDate(value: Date | string): Date {
    return value instanceof Date ? value : new Date(value)
}

/** Map a deployment row to the domain shape, coercing the timestamps. */
function toDeployment(row: {
    id: string
    serviceId: string
    status: string
    createdAt: Date | string
    deployCompletedAt: Date | string | null
    errorMessage: string | null
}): DeploymentRow {
    return {
        id: row.id,
        serviceId: row.serviceId,
        status: row.status,
        createdAt: toDate(row.createdAt),
        deployCompletedAt:
            row.deployCompletedAt == null
                ? null
                : toDate(row.deployCompletedAt),
        errorMessage: row.errorMessage,
    }
}

/** Map a report row to the domain shape, normalising the timestamps. */
function toReport(row: typeof analyticsReports.$inferSelect): ReportRow {
    return {
        id: row.id,
        name: row.name,
        status: row.status,
        generatedAt: row.generatedAt == null ? null : toDate(row.generatedAt),
        periodStart: toDate(row.periodStart),
        periodEnd: toDate(row.periodEnd),
        format: row.format,
        sizeBytes: row.sizeBytes ?? 0,
        content: row.content,
        sections: row.sections ?? [],
        errorMessage: row.errorMessage,
        configId: row.configId ?? null,
    }
}

function toReportConfig(
    row: typeof analyticsReportConfigs.$inferSelect
): ReportConfigRow {
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        metrics: row.metrics,
        schedule: row.schedule,
        format: row.format,
        recipients: row.recipients ?? [],
        createdAt: toDate(row.createdAt),
        updatedAt: toDate(row.updatedAt),
    }
}

function toDelivery(
    row: typeof analyticsReportDeliveries.$inferSelect
): ReportDeliveryRow {
    return {
        id: row.id,
        configId: row.configId,
        reportId: row.reportId,
        status: row.status,
        periodStart: toDate(row.periodStart),
        periodEnd: toDate(row.periodEnd),
        recipients: row.recipients,
        format: row.format,
        sizeBytes: row.sizeBytes,
        attempts: row.attempts,
        errorMessage: row.errorMessage,
        deliveredAt: row.deliveredAt == null ? null : toDate(row.deliveredAt),
        createdAt: toDate(row.createdAt),
    }
}
