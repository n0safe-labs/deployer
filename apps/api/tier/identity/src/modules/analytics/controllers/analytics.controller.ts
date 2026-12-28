import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Context, Effect } from 'effect'

import type { RequestContextInput } from '@deployer/effect-orpc'
import { analyticsContract } from '@deployer/identity-contracts'
import { accessRequired, inBoundary, procedure } from '@deployer/nest-effect'
import { roleNamesWithPermission } from '@deployer/shared/core/authz/role-catalog/role-catalog'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { liveSnapshot } from '@deployer/shared/core/utils/live-snapshot/live-snapshot.utils'
import { ServiceClients } from '@deployer/shared/server'

import { Analytics } from '../access/analytics.resource'
import { csvOfReportContent } from '../domain/analytics/analytics.csv'
import { AnalyticsFieldRequired } from '../domain/analytics/analytics.errors'
import { pdfOfReportContent } from '../domain/analytics/analytics.report-render'
import { AnalyticsRepository } from '../repositories/analytics.repository'
import {
    AnalyticsService,
    type DeploymentMetricsQuery,
} from '../services/analytics.service'

/**
 * The collaborators a database-backed analytics use case yields, captured while the request
 * fiber is still alive.
 *
 * ── WHY THIS READS TAGS AND NOT THE WHOLE MODULE CONTEXT ───────────────────
 * `AnalyticsService` names the collaborators each operation yields; the controller's stream
 * handlers have to provide exactly that set to a timer tick. Reading the module's whole
 * context with `Effect.context()` erased the requirement (the cast was the bug): a use case
 * that started yielding another service would keep compiling and fail at runtime with
 * `Service not found`. Yielding the tags by name makes that a compile error here, where the
 * capture happens.
 */
const analyticsPorts = () =>
    Effect.gen(function* () {
        const repository = yield* AnalyticsRepository
        const database = yield* DatabasePort
        const clients = yield* ServiceClients
        const secrets = yield* PlatformSecret
        return Context.make(AnalyticsRepository, repository)
            .pipe(Context.add(DatabasePort, database))
            .pipe(Context.add(ServiceClients, clients))
            .pipe(Context.add(PlatformSecret, secrets))
    })

/**
 * Builds the "run one snapshot" callback for a streaming procedure.
 *
 * ── WHY THE CONTEXT IS CAPTURED, NOT ERASED ────────────────────────────────
 * A `liveSnapshot` evaluation runs on a TIMER, outside the request fiber that
 * produced it. `Effect.runPromise` therefore starts from an EMPTY context, and an
 * analytics query requires `AnalyticsRepository` (which itself requires
 * `DatabasePort`). Running the bare effect there fails with
 *
 *   Service not found: identity/AnalyticsRepository
 *
 * — a defect, so `liveSnapshot` swallowed it and the stream silently emitted
 * nothing. The caller captures the repository and database tags while the request
 * fiber is alive, and each tick re-provides them. Same shape as `streamSwarmConfig`
 * in the fleet service.
 */
const snapshotOf =
    (
        ports: Context.Context<
            | AnalyticsRepository
            | DatabasePort
            | PlatformSecret
            | ServiceClients
        >,
        context: RequestContextInput
    ) =>
    <A, E>(
        effect: Effect.Effect<
            A,
            E,
            AnalyticsRepository | DatabasePort | PlatformSecret | ServiceClients
        >
    ): Effect.Effect<A, E> =>
        // The collaborators are re-provided per tick; `inBoundary` re-enters the
        // request boundary (actor, correlation) because a timer runs outside the request fiber.
        inBoundary(
            context,
            effect.pipe(Effect.provideContext(ports))
        ) as Effect.Effect<A, E>

/**
 * Re-evaluation cadence for the streaming (`…/stream`) siblings.
 *
 * These are the intervals the dashboard used to poll at, moved to the server: one
 * evaluation per stream feeds every subscriber, and only CHANGED payloads are
 * pushed. A metrics rollup has no domain event to hang an update off, so the
 * sample interval is the honest mechanism — see `liveSnapshot()`.
 */
const STREAM_INTERVAL = {
    realTime: 10_000,
    serviceHealth: 15_000,
    resourceMetrics: 30_000,
    resourceUsage: 30_000,
    deploymentMetrics: 60_000,
    deploymentUsage: 60_000,
} as const

/**
 * The analytics domain's oRPC surface.
 *
 * ── A CONTROLLER CONTAINS NO RULE ───────────────────────────────────────────
 * Each method binds a contract procedure, takes the actor from the context, and
 * delegates. Reading it tells you which procedures exist and what they call — which is
 * what makes "no business logic leaked into the transport" checkable by eye.
 *
 * ── WHY EVERY PROCEDURE IS AUTHENTICATED ────────────────────────────────────
 * Analytics reports on the whole platform: every deployment, every service, host
 * resource usage. There is no anonymous analytics: the data is operationally sensitive
 * (it reveals what is deployed, when, and how it fails), so the actor is resolved on
 * every call even where the handler does not branch on it.
 */

/**
 * The roles that may read analytics, read from the CATALOGUE rather than listed here.
 *
 * A hardcoded `["superAdmin", "admin", "operator"]` is a second, silently-drifting copy of the role table: a custom role
 * granted `analytics:read` would be refused, and a role that lost the permission would still pass. The declaration on the
 * contract (`analytics:read`) is the same permission this asks for, so the interim role gate and the gate agree.
 */
const analyticsRoles = () => roleNamesWithPermission('analytics:read')

@Controller()
export class AnalyticsController {
    // ─── Metrics ────────────────────────────────────────────────────────────

    @Implement(analyticsContract.getResourceMetrics)
    getResourceMetrics() {
        return procedure(analyticsContract.getResourceMetrics)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                return yield* analytics.resourceMetrics(readMetricsQuery(input))
            })
    }

    @Implement(analyticsContract.getResourceMetricsStream)
    getResourceMetricsStream() {
        return procedure(analyticsContract.getResourceMetricsStream)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input, context }) {
                const analytics = yield* AnalyticsService
                // A host reading yields no collaborator, so a tick only re-enters the request
                // boundary — there is nothing to capture.
                return liveSnapshot(
                    inBoundary(
                        context,
                        analytics.resourceMetrics(readMetricsQuery(input))
                    ),
                    {
                        intervalMs: STREAM_INTERVAL.resourceMetrics,
                    }
                )
            })
    }

    @Implement(analyticsContract.getApplicationMetrics)
    getApplicationMetrics() {
        return procedure(analyticsContract.getApplicationMetrics)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                return yield* analytics.applicationMetrics(
                    readMetricsQuery(input)
                )
            })
    }

    @Implement(analyticsContract.getDatabaseMetrics)
    getDatabaseMetrics() {
        return procedure(analyticsContract.getDatabaseMetrics)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                return yield* analytics.databaseMetrics(readMetricsQuery(input))
            })
    }

    @Implement(analyticsContract.getDeploymentMetrics)
    getDeploymentMetrics() {
        return procedure(analyticsContract.getDeploymentMetrics)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                return yield* analytics.deploymentMetrics(
                    readMetricsQuery(input)
                )
            })
    }

    @Implement(analyticsContract.getDeploymentMetricsStream)
    getDeploymentMetricsStream() {
        return procedure(analyticsContract.getDeploymentMetricsStream)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input, context }) {
                const analytics = yield* AnalyticsService
                const ports = yield* analyticsPorts()
                return liveSnapshot(
                    snapshotOf(
                        ports,
                        context
                    )(analytics.deploymentMetrics(readMetricsQuery(input))),
                    {
                        intervalMs: STREAM_INTERVAL.deploymentMetrics,
                    }
                )
            })
    }

    @Implement(analyticsContract.getServiceHealth)
    getServiceHealth() {
        return procedure(analyticsContract.getServiceHealth)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                return yield* analytics.serviceHealth(readServices(input))
            })
    }

    @Implement(analyticsContract.getServiceHealthStream)
    getServiceHealthStream() {
        return procedure(analyticsContract.getServiceHealthStream)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input, context }) {
                const analytics = yield* AnalyticsService
                const ports = yield* analyticsPorts()
                return liveSnapshot(
                    snapshotOf(
                        ports,
                        context
                    )(analytics.serviceHealth(readServices(input))),
                    {
                        intervalMs: STREAM_INTERVAL.serviceHealth,
                    }
                )
            })
    }

    @Implement(analyticsContract.getRealTimeMetrics)
    getRealTimeMetrics() {
        return procedure(analyticsContract.getRealTimeMetrics)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                return yield* analytics.realtimeMetrics(readServices(input))
            })
    }

    @Implement(analyticsContract.getRealTimeMetricsStream)
    getRealTimeMetricsStream() {
        return procedure(analyticsContract.getRealTimeMetricsStream)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input, context }) {
                const analytics = yield* AnalyticsService
                const ports = yield* analyticsPorts()
                return liveSnapshot(
                    snapshotOf(
                        ports,
                        context
                    )(analytics.realtimeMetrics(readServices(input))),
                    {
                        intervalMs: STREAM_INTERVAL.realTime,
                    }
                )
            })
    }

    // ─── Usage ──────────────────────────────────────────────────────────────

    @Implement(analyticsContract.getResourceUsage)
    getResourceUsage() {
        return procedure(analyticsContract.getResourceUsage)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                return yield* analytics.resourceUsage({
                    timeRange: readString(input, 'timeRange', '1d'),
                    resource: readString(input, 'resource', 'all'),
                    aggregation: readString(input, 'aggregation', 'average'),
                })
            })
    }

    @Implement(analyticsContract.getResourceUsageStream)
    getResourceUsageStream() {
        return procedure(analyticsContract.getResourceUsageStream)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input, context }) {
                const analytics = yield* AnalyticsService
                // A host reading yields no collaborator, so a tick only re-enters the request
                // boundary — there is nothing to capture.
                return liveSnapshot(
                    inBoundary(
                        context,
                        analytics.resourceUsage({
                            timeRange: readString(input, 'timeRange', '1d'),
                            resource: readString(input, 'resource', 'all'),
                            aggregation: readString(
                                input,
                                'aggregation',
                                'average'
                            ),
                        })
                    ),
                    {
                        intervalMs: STREAM_INTERVAL.resourceUsage,
                    }
                )
            })
    }

    @Implement(analyticsContract.getUserActivity)
    getUserActivity() {
        return procedure(analyticsContract.getUserActivity)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                return yield* analytics.userActivity({
                    timeRange: readString(input, 'timeRange', '1d'),
                    ...readOptionalString(input, 'userId'),
                    ...readOptionalString(input, 'action'),
                    ...readOptionalString(input, 'resource'),
                    limit: readNumber(input, 'limit', 100),
                    offset: readNumber(input, 'offset', 0),
                })
            })
    }

    @Implement(analyticsContract.getActivitySummary)
    getActivitySummary() {
        return procedure(analyticsContract.getActivitySummary)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                const query = readQuery(input)
                return yield* analytics.activitySummary({
                    ...(typeof query.period === 'string'
                        ? { period: query.period }
                        : {}),
                    ...(typeof query.granularity === 'string'
                        ? { granularity: query.granularity }
                        : {}),
                    ...(typeof query.limit === 'number'
                        ? { limit: query.limit }
                        : {}),
                })
            })
    }

    @Implement(analyticsContract.getApiUsage)
    getApiUsage() {
        return procedure(analyticsContract.getApiUsage)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                return yield* analytics.apiUsage({
                    timeRange: readString(input, 'timeRange', '1d'),
                    groupBy: readString(input, 'groupBy', 'endpoint'),
                    limit: readNumber(input, 'limit', 20),
                })
            })
    }

    @Implement(analyticsContract.getDeploymentUsage)
    getDeploymentUsage() {
        return procedure(analyticsContract.getDeploymentUsage)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                return yield* analytics.deploymentUsage({
                    timeRange: readString(input, 'timeRange', '1d'),
                    ...readOptionalString(input, 'projectId'),
                    ...readOptionalString(input, 'userId'),
                })
            })
    }

    @Implement(analyticsContract.getDeploymentUsageStream)
    getDeploymentUsageStream() {
        return procedure(analyticsContract.getDeploymentUsageStream)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input, context }) {
                const analytics = yield* AnalyticsService
                const ports = yield* analyticsPorts()
                return liveSnapshot(
                    snapshotOf(
                        ports,
                        context
                    )(
                        analytics.deploymentUsage({
                            timeRange: readString(input, 'timeRange', '1d'),
                            ...readOptionalString(input, 'projectId'),
                            ...readOptionalString(input, 'userId'),
                        })
                    ),
                    {
                        intervalMs: STREAM_INTERVAL.deploymentUsage,
                    }
                )
            })
    }

    @Implement(analyticsContract.getStorageUsage)
    getStorageUsage() {
        return procedure(analyticsContract.getStorageUsage)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                return yield* analytics.storageUsage({
                    timeRange: readString(input, 'timeRange', '1d'),
                    breakdown: readString(input, 'breakdown', 'total'),
                })
            })
    }

    // ─── Reports ────────────────────────────────────────────────────────────

    /**
     * Report generation and deletion declare `analytics:read`: the catalog has no analytics WRITE permission yet, and
     * `requirePlatformRole(analyticsRoles())` already admits exactly the roles that hold `analytics:read`. Declaring the
     * read keeps the boot audit honest without widening the caller set; the missing permission is the remaining gap.
     */

    @Implement(analyticsContract.generateReport)
    generateReport() {
        return procedure(analyticsContract.generateReport)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .use(requirePlatformRole(analyticsRoles()))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                // The contract declares `{ reportId, status, message }`. Generation is synchronous here, but the
                // shape is a handle so a caller polls `getReport` and a later move to background generation does
                // not change the contract.
                const report = yield* analytics.generateReport({
                    period: input.period,
                    includeResourceUsage: input.includeResourceUsage,
                    includeApplicationMetrics: input.includeApplicationMetrics,
                    includeDatabaseMetrics: input.includeDatabaseMetrics,
                    includeDeploymentAnalytics:
                        input.includeDeploymentAnalytics,
                    includeServiceHealth: input.includeServiceHealth,
                    includeUserActivity: input.includeUserActivity,
                    format: input.format,
                })

                return {
                    reportId: report.id,
                    status: report.status as
                        'pending' | 'generating' | 'completed' | 'failed',
                    message:
                        report.status === 'completed'
                            ? `report generated with ${String(report.sections.length)} section(s)`
                            : (report.errorMessage ??
                              'report generation failed'),
                }
            })
    }

    @Implement(analyticsContract.getReport)
    getReport() {
        return procedure(analyticsContract.getReport)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                const report = yield* analytics.findReport(
                    input.params.reportId
                )

                // A `failed` report returns the status stub, which carries the error, so a caller learns why it
                // failed instead of receiving a half-empty report object.
                if (report.status !== 'completed') {
                    return {
                        id: report.id,
                        status: report.status as
                            'pending' | 'generating' | 'failed',
                        ...(report.errorMessage === null
                            ? {}
                            : { error: report.errorMessage }),
                    }
                }

                return {
                    id: report.id,
                    name: report.name,
                    generatedAt: report.generatedAt ?? new Date(),
                    period: {
                        start: report.periodStart,
                        end: report.periodEnd,
                    },
                    summary: summaryOf(report.content),
                    resourceUsage: [],
                    applicationMetrics: [],
                    databaseMetrics: [],
                    deploymentAnalytics: [],
                    serviceHealth: [],
                }
            })
    }

    @Implement(analyticsContract.listReports)
    listReports() {
        return procedure(analyticsContract.listReports)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                const limit = input.query?.limit ?? 20
                const offset = input.query?.offset ?? 0
                const page = yield* analytics.listReports(
                    limit,
                    offset,
                    input.query?.status
                )

                return {
                    data: page.data.map((report) => ({
                        id: report.id,
                        name: report.name,
                        status: report.status as
                            'pending' | 'generating' | 'completed' | 'failed',
                        ...(report.generatedAt === null
                            ? {}
                            : { generatedAt: report.generatedAt }),
                        period: {
                            start: report.periodStart,
                            end: report.periodEnd,
                        },
                        format: report.format as 'json' | 'pdf' | 'csv',
                        size: report.sizeBytes,
                    })),
                    total: page.total,
                    limit,
                    offset,
                }
            })
    }

    @Implement(analyticsContract.deleteReport)
    deleteReport() {
        return procedure(analyticsContract.deleteReport)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .use(requirePlatformRole(analyticsRoles()))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                yield* analytics.deleteReport(input.params.reportId)
                return { success: true, message: 'report deleted' }
            })
    }

    @Implement(analyticsContract.downloadReport)
    downloadReport() {
        return procedure(analyticsContract.downloadReport)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                const report = yield* analytics.downloadReport(
                    input.params.reportId
                )
                return {
                    downloadUrl: `/analytics/reports/${input.params.reportId}/content`,
                    // A SHORT expiry on purpose: the URL is not signed, so it is only safe because the content route
                    // is itself authenticated. The handle is meant to be used immediately, not stored.
                    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
                    format: report.format as 'json' | 'pdf' | 'csv',
                    size: report.sizeBytes,
                }
            })
    }

    @Implement(analyticsContract.getReportContent)
    getReportContent() {
        return procedure(analyticsContract.getReportContent)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                // The service refuses a report that did not complete, so the file a caller saves is never an empty
                // shell of a failed run.
                const report = yield* analytics.downloadReport(
                    input.params.reportId
                )
                // The stored format decides the bytes. A scheduled PDF is rendered by
                // the same declaration the delivery used; an old JSON row stays JSON.
                const format =
                    report.format === 'csv'
                        ? 'csv'
                        : report.format === 'pdf'
                          ? 'pdf'
                          : 'json'
                const text =
                    format === 'csv'
                        ? csvOfReportContent(report.content)
                        : format === 'pdf'
                          ? pdfOfReportContent(report.content, report.name)
                          : JSON.stringify(report.content ?? {}, null, 2)
                const mediaType =
                    format === 'csv'
                        ? 'text/csv; charset=utf-8'
                        : format === 'pdf'
                          ? 'application/pdf'
                          : 'application/json; charset=utf-8'
                return new File(
                    [text],
                    `report-${input.params.reportId}.${format}`,
                    { type: mediaType }
                )
            })
    }

    // ─── Report configurations ──────────────────────────────────────────────

    @Implement(analyticsContract.createReportConfig)
    createReportConfig() {
        return procedure(analyticsContract.createReportConfig)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .use(requirePlatformRole(analyticsRoles()))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                // The compact `create()` builder FLATTENS the body into the input, so the payload's fields sit on `input`.
                // Every field is optional in the schema, but a stored configuration needs a name and a metric selection:
                // the check names the missing field instead of surfacing a NOT NULL violation.
                const config = yield* Effect.gen(function* () {
                    const name = yield* requireField(input.name, 'name')
                    const metrics = yield* requireField(
                        input.metrics,
                        'metrics'
                    )
                    return yield* analytics.createReportConfig({
                        name,
                        ...(input.description === undefined
                            ? {}
                            : { description: input.description }),
                        metrics,
                        schedule: input.schedule,
                        recipients: input.recipients,
                        format: input.format,
                    })
                })
                return toConfigOutput(config)
            })
    }

    @Implement(analyticsContract.listReportConfigs)
    listReportConfigs() {
        return procedure(analyticsContract.listReportConfigs)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                const limit = input.query?.limit ?? 20
                const offset = input.query?.offset ?? 0
                const page = yield* analytics.listReportConfigs(limit, offset)
                return {
                    data: page.data.map(toConfigOutput),
                    total: page.total,
                    limit,
                    offset,
                }
            })
    }

    @Implement(analyticsContract.updateReportConfig)
    updateReportConfig() {
        return procedure(analyticsContract.updateReportConfig)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .use(requirePlatformRole(analyticsRoles()))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                // The update contract declares its patch under `body`, alongside the path parameter.
                const body = input.body ?? {}
                const updated = yield* analytics.updateReportConfig(
                    input.params.configId,
                    {
                        ...(body.name === undefined ? {} : { name: body.name }),
                        ...(body.description === undefined
                            ? {}
                            : { description: body.description }),
                        ...(body.metrics === undefined
                            ? {}
                            : { metrics: body.metrics }),
                        ...(body.schedule === undefined
                            ? {}
                            : { schedule: body.schedule }),
                        ...(body.recipients === undefined
                            ? {}
                            : { recipients: body.recipients }),
                        ...(body.format === undefined
                            ? {}
                            : { format: body.format }),
                    }
                )
                return toConfigOutput(updated)
            })
    }

    @Implement(analyticsContract.deleteReportConfig)
    deleteReportConfig() {
        return procedure(analyticsContract.deleteReportConfig)
            .use(requireAuth())
            .use(accessRequired(Analytics.can('read')))
            .use(requirePlatformRole(analyticsRoles()))
            .effect(function* ({ input }) {
                const analytics = yield* AnalyticsService
                yield* analytics.deleteReportConfig(input.params.configId)
                return {
                    success: true,
                    message: 'report configuration deleted',
                }
            })
    }
}

/**
 * The metrics query, with defaults for every optional field.
 *
 * ── WHY THIS TAKES `unknown` AND NARROWS ────────────────────────────────────
 * The contracts are not uniform about optionality: some declare
 * `.query(schema.optional())` (so `query` may be absent) and others declare
 * `.query(schema)` (so it is always present). Handling that per procedure meant two
 * shapes and 42 type errors; the fields also arrive as `readonly` arrays in some
 * declarations and mutable in others.
 *
 * This reads the handful of fields it needs off whatever arrived, WITH defaults, so one
 * helper serves both contract forms. It is not a loosening of type safety: the input
 * schemas already validated every field, so the narrowing here is choosing defaults for
 * validated values rather than re-validating untrusted ones.
 */
function readQuery(source: unknown): Record<string, unknown> {
    if (source === null || typeof source !== 'object') return {}
    const record = source as Record<string, unknown>
    const query = record.query
    return query !== null && typeof query === 'object'
        ? (query as Record<string, unknown>)
        : {}
}

/**
 * The metrics query, with defaults for every optional field.
 *
 * ── WHY IT ALSO READS `compare` AND `groupBy` ───────────────────────────────
 * Both are declared on `getDeploymentMetricsInputSchema` and advertised by the
 * output, so dropping them here made the contract a promise neither end could
 * keep: the compare selector could only say "not available yet" and a breakdown
 * could never be returned. Reading them here is what lets the service answer;
 * the three metrics procedures ignore the extra keys.
 */
function readMetricsQuery(source: unknown): DeploymentMetricsQuery {
    const query = readQuery(source)
    return {
        timeRange: (typeof query.timeRange === 'string'
            ? query.timeRange
            : '1d') as DeploymentMetricsQuery['timeRange'],
        granularity: (typeof query.granularity === 'string'
            ? query.granularity
            : 'hour') as DeploymentMetricsQuery['granularity'],
        ...(Array.isArray(query.metrics)
            ? { metrics: query.metrics as string[] }
            : {}),
        ...(Array.isArray(query.services)
            ? { services: query.services as string[] }
            : {}),
        compare: query.compare === 'previous' ? 'previous' : 'none',
        ...(query.groupBy === 'service' || query.groupBy === 'project'
            ? { groupBy: query.groupBy }
            : {}),
    }
}

/** `services` from a query that may or may not be present. */
function readServices(source: unknown): readonly string[] | undefined {
    const query = readQuery(source)
    return Array.isArray(query.services)
        ? (query.services as string[])
        : undefined
}

/** A string field, or its default when absent or of the wrong type. */
function readString<T extends string>(
    source: unknown,
    field: string,
    fallback: T
): T {
    const value = readQuery(source)[field]
    return (
        typeof value === 'string' && value.length > 0 ? value : fallback
    ) as T
}

/** A number field, or its default when absent or of the wrong type. */
function readNumber(source: unknown, field: string, fallback: number): number {
    const value = readQuery(source)[field]
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : fallback
}

/**
 * An optional string field, as a spreadable patch.
 *
 * ── WHY A SPREAD AND NOT `undefined` ────────────────────────────────────────
 * The repository's inputs use `exactOptionalPropertyTypes` semantics, where
 * `{ userId: undefined }` is NOT the same as `{}` — the former asserts the key exists
 * with an undefined value. Spreading `{}` when the field is absent is what keeps
 * "not supplied" distinct from "supplied as undefined", which is how an optional
 * filter avoids becoming an active `= NULL` comparison.
 */
function readOptionalString(
    source: unknown,
    field: string
): Record<string, string> {
    const value = readQuery(source)[field]
    return typeof value === 'string' && value.length > 0
        ? { [field]: value }
        : {}
}

/**
 * A field the caller must supply, or a readable validation error.
 *
 * ── WHY THIS EXISTS DESPITE THE SCHEMA ──────────────────────────────────────
 * `reportConfigurationSchema` declares every field optional, but a stored configuration
 * needs a name and a metric selection — the columns are `NOT NULL`. Without this check
 * the omission surfaces as a database constraint violation; with it, the caller is told
 * which field is missing.
 */
function requireField<T>(
    value: T | undefined,
    field: string
): Effect.Effect<T, AnalyticsFieldRequired> {
    return value === undefined
        ? Effect.fail(new AnalyticsFieldRequired({ field }))
        : Effect.succeed(value)
}

/** Map a config row to the contract's output shape. */
function toConfigOutput(row: {
    id: string
    name: string
    description: string | null
    metrics: string[]
    schedule: string
    format?: string
    recipients: string[]
    createdAt: Date
    updatedAt: Date
    lastDelivery?: {
        status: 'claimed' | 'delivered' | 'failed'
        periodStart: Date
        periodEnd: Date
        recipients: string[]
        format: string
        errorMessage: string | null
        deliveredAt: Date | null
        createdAt: Date
    } | null
}) {
    return {
        id: row.id,
        name: row.name,
        ...(row.description === null ? {} : { description: row.description }),
        metrics: row.metrics,
        schedule: row.schedule as 'none' | 'daily' | 'weekly' | 'monthly',
        format: row.format === 'pdf' ? ('pdf' as const) : ('csv' as const),
        recipients: row.recipients,
        lastDelivery:
            row.lastDelivery === undefined || row.lastDelivery === null
                ? null
                : {
                      status:
                          row.lastDelivery.status === 'delivered'
                              ? ('delivered' as const)
                              : ('failed' as const),
                      at:
                          row.lastDelivery.deliveredAt ??
                          row.lastDelivery.createdAt,
                      periodStart: row.lastDelivery.periodStart,
                      periodEnd: row.lastDelivery.periodEnd,
                      recipients: row.lastDelivery.recipients,
                      format: row.lastDelivery.format,
                      error:
                          row.lastDelivery.status === 'claimed'
                              ? 'The scheduler is still working on this period.'
                              : row.lastDelivery.errorMessage,
                  },
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

/**
 * The summary block of a stored report.
 *
 * ── WHY THIS READS THE CONTENT INSTEAD OF A COLUMN ─────────────────────────
 * The summary is not stored separately — it is derived from the deployment series the
 * report already contains, which is the same computation the usage endpoint performs.
 * Recomputing it here from stored content means the two cannot disagree: there is one
 * arithmetic, applied to one series.
 */
function summaryOf(content: unknown): {
    totalDeployments: number
    totalUsers: number
    totalRequests: number
    averageResponseTime: number
    errorRate: number
} {
    const data = content as {
        deploymentAnalytics?: { deploymentsCount?: number }[]
    } | null
    const buckets = data?.deploymentAnalytics ?? []
    const totalDeployments = buckets.reduce(
        (sum, bucket) => sum + (bucket.deploymentsCount ?? 0),
        0
    )

    // The three that have no source are reported as 0 IN THE SUMMARY because the shape
    // requires numbers, and the report records `*DataSource` alongside each section so a
    // reader can tell "zero" from "not measured".
    return {
        totalDeployments,
        totalUsers: 0,
        totalRequests: 0,
        averageResponseTime: 0,
        errorRate: 0,
    }
}
