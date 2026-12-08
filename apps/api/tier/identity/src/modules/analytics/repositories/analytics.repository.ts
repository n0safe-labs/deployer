import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    inArray,
    lt,
    lte,
    ne,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { healthChecks } from '@deployer/nest-schema/global/health/health'
import { analyticsReports } from '@deployer/nest-schema/global/identity/analytics'
import { analyticsReportConfigs } from '@deployer/nest-schema/global/identity/analytics'
import { analyticsReportDeliveries } from '@deployer/nest-schema/global/identity/report-delivery'
import {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import {
    deploymentRollbacks,
    deployments,
} from '@deployer/nest-schema/global/runtime/deployment'

import {
    DatabasePort,
    type DatabaseShape,
} from '@identity/core/database/database.port'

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
 * READS them, which is exactly what the ownership registry in `@deployer/nest-schema`
 * records: one writer, and readers who must not mutate. Reporting is inherently a
 * read-across concern, so the alternative — asking runtime for every deployment one
 * HTTP call at a time — would turn one dashboard into hundreds of round trips.
 */
class AnalyticsQueries {
    constructor(private readonly database: DatabaseShape) {}

    /** Deployments created inside the window, optionally scoped to services. */
    async deploymentsInRange(
        start: Date,
        end: Date,
        serviceIds?: string[]
    ): Promise<DeploymentRow[]> {
        const conditions: SQL[] = [
            gte(deployments.createdAt, start),
            lte(deployments.createdAt, end),
        ]
        if (serviceIds !== undefined && serviceIds.length > 0) {
            // `inArray` only when the caller actually scoped: an empty array would render
            // `IN ()`, which matches nothing and would silently report zero activity for a
            // request that meant "all services".
            conditions.push(inArray(deployments.serviceId, serviceIds))
        }

        const rows = await this.database.db
            .select({
                id: deployments.id,
                serviceId: deployments.serviceId,
                status: deployments.status,
                createdAt: deployments.createdAt,
                deployCompletedAt: deployments.deployCompletedAt,
                errorMessage: deployments.errorMessage,
            })
            .from(deployments)
            .where(and(...conditions))
            .orderBy(asc(deployments.createdAt))

        return rows.map(toDeployment)
    }

    /**
     * Rollbacks recorded inside the window.
     *
     * Timed by `startedAt` with a fallback to `completedAt`: the column is nullable
     * because a rollback is written when it begins and completed later, so a row read
     * mid-flight has no completion time. Falling back keeps an in-progress rollback in
     * the count rather than dropping it from the bucket it belongs to.
     */
    async rollbacksInRange(start: Date, end: Date): Promise<RollbackRow[]> {
        const rows = await this.database.db
            .select({
                deploymentId: deploymentRollbacks.fromDeploymentId,
                status: deploymentRollbacks.status,
                startedAt: deploymentRollbacks.startedAt,
                completedAt: deploymentRollbacks.completedAt,
            })
            .from(deploymentRollbacks)
            .where(
                and(
                    gte(deploymentRollbacks.startedAt, start),
                    lte(deploymentRollbacks.startedAt, end)
                )
            )

        return rows.map((row) => ({
            deploymentId: row.deploymentId,
            status: row.status,
            createdAt: toDate(row.startedAt ?? row.completedAt ?? new Date(0)),
        }))
    }

    /** Service identities, optionally narrowed to a set of names. */
    async serviceRows(serviceNames?: string[]): Promise<ServiceRow[]> {
        const where =
            serviceNames !== undefined && serviceNames.length > 0
                ? inArray(services.name, serviceNames)
                : undefined
        const rows = await this.database.db
            .select({
                id: services.id,
                name: services.name,
                projectId: services.projectId,
            })
            .from(services)
            .where(where)
        return rows.map((row) => ({
            id: row.id,
            name: row.name,
            projectId: row.projectId,
        }))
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
    async latestDeploymentPerService(
        serviceIds: string[]
    ): Promise<Map<string, DeploymentRow>> {
        if (serviceIds.length === 0) return new Map()

        const rows = await this.database.db
            .select({
                id: deployments.id,
                serviceId: deployments.serviceId,
                status: deployments.status,
                createdAt: deployments.createdAt,
                deployCompletedAt: deployments.deployCompletedAt,
                errorMessage: deployments.errorMessage,
            })
            .from(deployments)
            .where(inArray(deployments.serviceId, serviceIds))
            .orderBy(desc(deployments.createdAt))

        // Ordered newest-first, so the first row for a service is its latest. The explicit
        // comparison is kept anyway: it costs nothing and means a change to the ordering
        // cannot silently turn "latest" into "first seen".
        const latest = new Map<string, DeploymentRow>()
        for (const row of rows) {
            const candidate = toDeployment(row)
            const existing = latest.get(candidate.serviceId)
            if (
                existing === undefined ||
                candidate.createdAt.getTime() > existing.createdAt.getTime()
            ) {
                latest.set(candidate.serviceId, candidate)
            }
        }
        return latest
    }

    /**
     * The latest probe result per service.
     *
     * ── WHY THIS IS ONE QUERY ───────────────────────────────────────────────
     * The service-health card lists every service, so a per-service lookup is an N+1. Newest-first and a
     * first-wins reduction give the same answer with one round trip.
     */
    async latestHealthCheckPerService(
        serviceIds: string[]
    ): Promise<Map<string, HealthCheckRow>> {
        if (serviceIds.length === 0) return new Map()

        const rows = await this.database.db
            .select({
                serviceId: healthChecks.serviceId,
                status: healthChecks.status,
                message: healthChecks.message,
                checkedAt: healthChecks.checkedAt,
                responseTime: healthChecks.responseTime,
            })
            .from(healthChecks)
            .where(inArray(healthChecks.serviceId, serviceIds))
            .orderBy(desc(healthChecks.checkedAt))

        const latest = new Map<string, HealthCheckRow>()
        for (const row of rows) {
            if (latest.has(row.serviceId)) continue
            latest.set(row.serviceId, {
                status: row.status,
                message: row.message,
                checkedAt: row.checkedAt,
                responseTime: row.responseTime,
            })
        }
        return latest
    }

    /** Probe totals per service in a window, for the uptime ratio. */
    async healthCheckStatsSince(
        serviceIds: string[],
        since: Date
    ): Promise<Map<string, HealthCheckStats>> {
        if (serviceIds.length === 0) return new Map()

        const rows = await this.database.db
            .select({
                serviceId: healthChecks.serviceId,
                status: healthChecks.status,
                value: count(),
            })
            .from(healthChecks)
            .where(
                and(
                    inArray(healthChecks.serviceId, serviceIds),
                    gte(healthChecks.checkedAt, since)
                )
            )
            .groupBy(healthChecks.serviceId, healthChecks.status)

        const stats = new Map<string, { total: number; healthy: number }>()
        for (const row of rows) {
            const current = stats.get(row.serviceId) ?? {
                total: 0,
                healthy: 0,
            }
            current.total += row.value
            if (row.status === 'healthy') current.healthy += row.value
            stats.set(row.serviceId, current)
        }
        return stats
    }

    /** Project names for a set of ids, so a summary can show them. */
    async projectNamesByIds(ids: string[]): Promise<Map<string, string>> {
        if (ids.length === 0) return new Map()
        const rows = await this.database.db
            .select({ id: projects.id, name: projects.name })
            .from(projects)
            .where(inArray(projects.id, ids))
        return new Map(rows.map((row) => [row.id, row.name]))
    }

    /**
     * How many services each project has.
     *
     * Counted per project in ONE grouped query rather than by loading every service and
     * grouping in memory: the answer is a number per project, and a project with
     * thousands of services must not pull thousands of rows to display a count.
     */
    async serviceCountsByProjects(
        projectIds: string[]
    ): Promise<Map<string, number>> {
        if (projectIds.length === 0) return new Map()
        const rows = await this.database.db
            .select({ projectId: services.projectId, value: count() })
            .from(services)
            .where(inArray(services.projectId, projectIds))
            .groupBy(services.projectId)
        return new Map(rows.map((row) => [row.projectId, row.value]))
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
    async insertReport(input: {
        name: string
        // ── WHY THESE ARE LITERAL UNIONS AND NOT `string` ───────────────────────────
        // `format` and `status` are Postgres ENUM columns. A `string` does not satisfy the
        // insert's type (the driver wants one of the enum's members), and the failure is an
        // overload mismatch that says `'name' does not exist` — pointing at the wrong
        // property entirely. Declaring the unions here makes the constraint readable and the
        // error land on the actual problem.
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
    }): Promise<ReportRow> {
        const rows = await this.database.db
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
                generatedAt: input.status === 'completed' ? new Date() : null,
            })
            .returning()

        const row = rows[0]
        if (row === undefined) {
            // `returning()` on a successful insert always yields a row; its absence is a
            // driver-contract violation, not a user error.
            throw new Error('insert into analytics_reports returned no row')
        }
        return toReport(row)
    }

    async findReport(id: string): Promise<ReportRow | null> {
        const rows = await this.database.db
            .select()
            .from(analyticsReports)
            .where(eq(analyticsReports.id, id))
            .limit(1)
        const row = rows[0]
        return row === undefined ? null : toReport(row)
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
    async listReports(
        limit: number,
        offset: number,
        status?: ReportStatus
    ): Promise<{ data: ReportRow[]; total: number }> {
        const where =
            status === undefined
                ? undefined
                : eq(analyticsReports.status, status)
        const [rows, totals] = await Promise.all([
            this.database.db
                .select()
                .from(analyticsReports)
                .where(where)
                .orderBy(desc(analyticsReports.createdAt))
                .limit(limit)
                .offset(offset),
            this.database.db
                .select({ value: count() })
                .from(analyticsReports)
                .where(where),
        ])
        return { data: rows.map(toReport), total: totals[0]?.value ?? 0 }
    }

    /** Delete a report, reporting whether anything was removed. */
    async deleteReport(id: string): Promise<boolean> {
        const rows = await this.database.db
            .delete(analyticsReports)
            .where(eq(analyticsReports.id, id))
            .returning({ id: analyticsReports.id })
        return rows.length > 0
    }

    async insertReportConfig(input: {
        name: string
        description?: string | null
        metrics: string[]
        schedule: ReportSchedule
        recipients: string[]
        format?: 'csv' | 'pdf' | 'json'
    }): Promise<ReportConfigRow> {
        const rows = await this.database.db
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
            throw new Error(
                'insert into analytics_report_configs returned no row'
            )
        return toReportConfig(row)
    }

    async listReportConfigs(
        limit: number,
        offset: number
    ): Promise<{ data: ReportConfigRow[]; total: number }> {
        const [rows, totals] = await Promise.all([
            this.database.db
                .select()
                .from(analyticsReportConfigs)
                .orderBy(desc(analyticsReportConfigs.createdAt))
                .limit(limit)
                .offset(offset),
            this.database.db
                .select({ value: count() })
                .from(analyticsReportConfigs),
        ])
        return { data: rows.map(toReportConfig), total: totals[0]?.value ?? 0 }
    }

    /** Every configuration whose schedule is not paused; the worker decides due-ness. */
    async listScheduledReportConfigs(): Promise<ReportConfigRow[]> {
        const rows = await this.database.db
            .select()
            .from(analyticsReportConfigs)
            .where(ne(analyticsReportConfigs.schedule, 'none'))
            .orderBy(asc(analyticsReportConfigs.createdAt))
        return rows.map(toReportConfig)
    }

    /** The newest delivery per configuration, for the schedule list and the worker's due check. */
    async latestDeliveries(
        configIds: readonly string[]
    ): Promise<ReadonlyMap<string, ReportDeliveryRow>> {
        if (configIds.length === 0) return new Map()
        const rows = await this.database.db
            .select()
            .from(analyticsReportDeliveries)
            .where(inArray(analyticsReportDeliveries.configId, [...configIds]))
            .orderBy(desc(analyticsReportDeliveries.createdAt))
        const latest = new Map<string, ReportDeliveryRow>()
        for (const row of rows) {
            if (!latest.has(row.configId))
                latest.set(row.configId, toDelivery(row))
        }
        return latest
    }

    /** The newest delivery of one configuration, or null when it never ran. */
    async latestDelivery(configId: string): Promise<ReportDeliveryRow | null> {
        const rows = await this.database.db
            .select()
            .from(analyticsReportDeliveries)
            .where(eq(analyticsReportDeliveries.configId, configId))
            .orderBy(desc(analyticsReportDeliveries.createdAt))
            .limit(1)
        const row = rows[0]
        return row === undefined ? null : toDelivery(row)
    }

    /**
     * Record one delivery attempt.
     *
     * The unique `(config_id, period_start)` index makes this the idempotency gate:
     * a second worker tick for the same period inserts nothing and gets `null`, so
     * the caller knows not to send the mail twice.
     */
    async insertDelivery(input: {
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
    }): Promise<ReportDeliveryRow | null> {
        const rows = await this.database.db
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
                deliveredAt: input.status === 'delivered' ? new Date() : null,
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
    }

    /** Close a claimed delivery with its outcome. A missing id means nothing to update. */
    async completeDelivery(
        id: string,
        result: {
            status: 'delivered' | 'failed'
            reportId: string | null
            sizeBytes: number
            attempts: number
            errorMessage: string | null
        }
    ): Promise<ReportDeliveryRow | null> {
        const rows = await this.database.db
            .update(analyticsReportDeliveries)
            .set({
                status: result.status,
                reportId: result.reportId,
                sizeBytes: result.sizeBytes,
                attempts: result.attempts,
                errorMessage: result.errorMessage,
                deliveredAt: result.status === 'delivered' ? new Date() : null,
            })
            .where(eq(analyticsReportDeliveries.id, id))
            .returning()
        const row = rows[0]
        return row === undefined ? null : toDelivery(row)
    }

    /**
     * Drop claims a crashed worker never closed, so the period is not blocked forever.
     *
     * The unique index is the idempotency gate; deleting a stale claim is the one way
     * to make a period retryable again, and it is bounded by the age check.
     */
    async deleteStaleClaims(before: Date): Promise<number> {
        const rows = await this.database.db
            .delete(analyticsReportDeliveries)
            .where(
                and(
                    eq(analyticsReportDeliveries.status, 'claimed'),
                    lt(analyticsReportDeliveries.createdAt, before)
                )
            )
            .returning({ id: analyticsReportDeliveries.id })
        return rows.length
    }

    /** Stamp the rendered format/size on a generated report row. */
    async updateReportRendering(
        id: string,
        format: 'json' | 'csv' | 'pdf',
        sizeBytes: number
    ): Promise<void> {
        await this.database.db
            .update(analyticsReports)
            .set({ format, sizeBytes })
            .where(eq(analyticsReports.id, id))
    }

    /**
     * Update a stored config.
     *
     * Every field is optional and only the supplied ones are written, so a caller
     * changing the schedule cannot blank the metrics by omitting them — the usual
     * read-modify-write hazard with a PUT-shaped endpoint.
     */
    async updateReportConfig(
        id: string,
        updates: {
            name?: string
            description?: string | null
            metrics?: string[]
            schedule?: ReportSchedule
            recipients?: string[]
            format?: 'csv' | 'pdf' | 'json'
        }
    ): Promise<ReportConfigRow | null> {
        const rows = await this.database.db
            .update(analyticsReportConfigs)
            .set({
                ...(updates.name === undefined ? {} : { name: updates.name }),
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
        return row === undefined ? null : toReportConfig(row)
    }

    async deleteReportConfig(id: string): Promise<boolean> {
        const rows = await this.database.db
            .delete(analyticsReportConfigs)
            .where(eq(analyticsReportConfigs.id, id))
            .returning({ id: analyticsReportConfigs.id })
        return rows.length > 0
    }
}

/** Every query method, as an Effect that fails with `AnalyticsRepositoryFailure` (driver errors are wrapped, not leaked). */
type Effectful<T> = {
    readonly [K in keyof T]: T[K] extends (...args: infer A) => Promise<infer R>
        ? (
              ...args: A
          ) => Effect.Effect<R, AnalyticsRepositoryFailure, DatabasePort>
        : never
}

/** The repository contract: the queries below, each an Effect. */
export type AnalyticsRepositoryShape = Effectful<AnalyticsQueries>

/** One async database boundary; driver errors become `AnalyticsRepositoryFailure`. */
const attempt = <T>(
    operation: () => Promise<T>
): Effect.Effect<T, AnalyticsRepositoryFailure> =>
    Effect.tryPromise({
        try: operation,
        catch: (cause) => new AnalyticsRepositoryFailure({ cause }),
    })

/**
 * Tag and implementation together: the tag is the contract, `live` the Drizzle implementation.
 *
 * The database is yielded when a method runs, so the module provides this with `useClass` and a spec
 * substitutes the port with `Effect.provideService`. Each method delegates to the plain `AnalyticsQueries`
 * class over the connection it just opened, and wraps the driver call so a failure becomes a typed error
 * rather than a defect.
 */
export class AnalyticsRepository extends Context.Service<
    AnalyticsRepository,
    AnalyticsRepositoryShape
>()('identity/AnalyticsRepository') {
    static readonly live = class AnalyticsRepositoryImpl implements AnalyticsRepositoryShape {
        deploymentsInRange(
            start: Date,
            end: Date,
            serviceIds?: string[]
        ): ReturnType<AnalyticsRepositoryShape['deploymentsInRange']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).deploymentsInRange(
                        start,
                        end,
                        serviceIds
                    )
                )
            })
        }

        rollbacksInRange(
            start: Date,
            end: Date
        ): ReturnType<AnalyticsRepositoryShape['rollbacksInRange']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).rollbacksInRange(start, end)
                )
            })
        }

        serviceRows(
            serviceNames?: string[]
        ): ReturnType<AnalyticsRepositoryShape['serviceRows']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).serviceRows(serviceNames)
                )
            })
        }

        latestDeploymentPerService(
            serviceIds: string[]
        ): ReturnType<AnalyticsRepositoryShape['latestDeploymentPerService']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).latestDeploymentPerService(
                        serviceIds
                    )
                )
            })
        }

        latestHealthCheckPerService(
            serviceIds: string[]
        ): ReturnType<AnalyticsRepositoryShape['latestHealthCheckPerService']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).latestHealthCheckPerService(
                        serviceIds
                    )
                )
            })
        }

        healthCheckStatsSince(
            serviceIds: string[],
            since: Date
        ): ReturnType<AnalyticsRepositoryShape['healthCheckStatsSince']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).healthCheckStatsSince(
                        serviceIds,
                        since
                    )
                )
            })
        }

        projectNamesByIds(
            ids: string[]
        ): ReturnType<AnalyticsRepositoryShape['projectNamesByIds']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).projectNamesByIds(ids)
                )
            })
        }

        serviceCountsByProjects(
            projectIds: string[]
        ): ReturnType<AnalyticsRepositoryShape['serviceCountsByProjects']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).serviceCountsByProjects(
                        projectIds
                    )
                )
            })
        }

        insertReport(
            input: Parameters<AnalyticsQueries['insertReport']>[0]
        ): ReturnType<AnalyticsRepositoryShape['insertReport']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).insertReport(input)
                )
            })
        }

        findReport(
            id: string
        ): ReturnType<AnalyticsRepositoryShape['findReport']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).findReport(id)
                )
            })
        }

        listReports(
            limit: number,
            offset: number,
            status?: ReportStatus
        ): ReturnType<AnalyticsRepositoryShape['listReports']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).listReports(
                        limit,
                        offset,
                        status
                    )
                )
            })
        }

        deleteReport(
            id: string
        ): ReturnType<AnalyticsRepositoryShape['deleteReport']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).deleteReport(id)
                )
            })
        }

        insertReportConfig(
            input: Parameters<AnalyticsQueries['insertReportConfig']>[0]
        ): ReturnType<AnalyticsRepositoryShape['insertReportConfig']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).insertReportConfig(input)
                )
            })
        }

        listReportConfigs(
            limit: number,
            offset: number
        ): ReturnType<AnalyticsRepositoryShape['listReportConfigs']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).listReportConfigs(
                        limit,
                        offset
                    )
                )
            })
        }

        updateReportConfig(
            id: string,
            updates: Parameters<AnalyticsQueries['updateReportConfig']>[1]
        ): ReturnType<AnalyticsRepositoryShape['updateReportConfig']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).updateReportConfig(
                        id,
                        updates
                    )
                )
            })
        }

        deleteReportConfig(
            id: string
        ): ReturnType<AnalyticsRepositoryShape['deleteReportConfig']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).deleteReportConfig(id)
                )
            })
        }

        listScheduledReportConfigs(): ReturnType<
            AnalyticsRepositoryShape['listScheduledReportConfigs']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).listScheduledReportConfigs()
                )
            })
        }

        latestDeliveries(
            configIds: readonly string[]
        ): ReturnType<AnalyticsRepositoryShape['latestDeliveries']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).latestDeliveries(configIds)
                )
            })
        }

        latestDelivery(
            configId: string
        ): ReturnType<AnalyticsRepositoryShape['latestDelivery']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).latestDelivery(configId)
                )
            })
        }

        insertDelivery(
            input: Parameters<AnalyticsRepositoryShape['insertDelivery']>[0]
        ): ReturnType<AnalyticsRepositoryShape['insertDelivery']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).insertDelivery(input)
                )
            })
        }

        completeDelivery(
            id: string,
            result: Parameters<AnalyticsRepositoryShape['completeDelivery']>[1]
        ): ReturnType<AnalyticsRepositoryShape['completeDelivery']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).completeDelivery(id, result)
                )
            })
        }

        deleteStaleClaims(
            before: Date
        ): ReturnType<AnalyticsRepositoryShape['deleteStaleClaims']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).deleteStaleClaims(before)
                )
            })
        }

        updateReportRendering(
            id: string,
            format: 'json' | 'csv' | 'pdf',
            sizeBytes: number
        ): ReturnType<AnalyticsRepositoryShape['updateReportRendering']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* attempt(() =>
                    new AnalyticsQueries(database).updateReportRendering(
                        id,
                        format,
                        sizeBytes
                    )
                )
            })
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
