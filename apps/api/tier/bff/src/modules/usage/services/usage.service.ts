import { Context, Effect } from 'effect'

import type {
    InboxIncident,
    PlatformSloSummary,
    UsageGroupRow,
    UsageRange,
    UsageReport,
    UsageReportKind,
    UsageScreen,
    UsageSchedule,
    UsageSource,
} from '@deployer/bff-contracts'
import { analyticsContract } from '@deployer/identity-contracts'
import { Forbidden } from '@deployer/nest-effect'
import { projectContract } from '@deployer/project-contracts'
import {
    meteringContract as runtimeMeteringContract,
    type MeteringBucket,
} from '@deployer/runtime-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { ServiceClients } from '@deployer/shared/server'

import { IncidentService } from '../../inbox/services/incident/incident.service'
import { toPlatformSloSummary } from '../../platform-metrics/domain/platform-metrics.model'
import { PlatformMetricsRepository } from '../../platform-metrics/repositories/platform-metrics.repository'
import { attempt, newOutcomes } from '../../settings/read-outcome'
import {
    buildIncidentReport,
    buildSloReport,
    renderOperationalReport,
    reportFilename,
    type OperationalReportDocument,
} from '../operational-report.model'
import {
    OperationalReportRepository,
    type OperationalReportView,
} from '../repositories/operational-report.repository'
import { UsageClientsPort } from '../usage.clients.port'
import { UsageReportNotReadyError } from '../usage.errors'

import type { AttentionClientsPort } from '../../attention/attention.clients.port'
import type { IncidentRepository } from '../../inbox/repositories/incident.repository'

type DateLike = Date | string

/** The three kinds identity generates; the other two are rendered by this service. */
type IdentityReportKind = 'usage' | 'deployments' | 'audit'

/** How many incident generations one report records before it says it truncated. */
const INCIDENT_REPORT_CAP = 500

/** How many list pages the incident report will read before it stops and says so. */
const INCIDENT_REPORT_PAGE_CAP = 20

/** The incident page size the report asks for (the contract's maximum). */
const INCIDENT_REPORT_PAGE_SIZE = 100

/** A live read that either produced a document or names why it could not. */
type ReportBuild =
    | { readonly ok: true; readonly document: OperationalReportDocument }
    | { readonly ok: false; readonly reason: string }

/**
 * SLO and incident reports are platform-wide evidence (every tenant's probes and
 * outages), exactly like the incident ledger. The operations roles read them; any
 * other session is refused rather than shown a filtered subset that would look
 * complete.
 */
const OPERATIONAL_REPORT_REASON =
    'SLO and incident reports read platform-wide evidence; the operations roles own them.'

/** What a deployment analytics row looks like over the wire (dates arrive as ISO strings). */
type DeploymentPoint = {
    timestamp: DateLike
    deploymentsCount: number
}

type BreakdownEntry = {
    key: string
    deploymentsCount: number
    rollbackCount: number
}

type ReportRow = {
    id: string
    name: string
    status: 'pending' | 'generating' | 'completed' | 'failed'
    generatedAt?: DateLike
    period: { start: DateLike; end: DateLike }
    format: 'json' | 'pdf' | 'csv'
    size?: number
}

type ConfigRow = {
    id: string
    name: string
    metrics: readonly string[]
    schedule: 'none' | 'daily' | 'weekly' | 'monthly'
    recipients?: readonly string[]
    format?: 'json' | 'pdf' | 'csv'
    lastDelivery?: {
        status: 'delivered' | 'failed'
        at: DateLike
        periodStart: DateLike
        periodEnd: DateLike
        recipients: readonly string[]
        format: string
        error: string | null
    } | null
    createdAt: DateLike
    updatedAt: DateLike
}

const DAY_MS = 24 * 60 * 60 * 1000

/** The sections a screen-level kind selects, as identity's generate procedure names them. */
const SECTIONS: Record<
    IdentityReportKind,
    {
        includeResourceUsage: boolean
        includeDeploymentAnalytics: boolean
        includeUserActivity: boolean
    }
> = {
    usage: {
        includeResourceUsage: true,
        includeDeploymentAnalytics: false,
        includeUserActivity: false,
    },
    deployments: {
        includeResourceUsage: false,
        includeDeploymentAnalytics: true,
        includeUserActivity: false,
    },
    audit: {
        includeResourceUsage: false,
        includeDeploymentAnalytics: false,
        includeUserActivity: true,
    },
}

/** The metric a configuration selects for each screen-level kind. */
const METRICS: Record<IdentityReportKind, readonly string[]> = {
    usage: ['resourceUsage'],
    deployments: ['deploymentAnalytics'],
    audit: ['userActivity'],
}

const NAME: Record<UsageReportKind, string> = {
    usage: 'Resource usage report',
    deployments: 'Releases report',
    audit: 'Access audit report',
    slo: 'SLO report',
    incident: 'Incident report',
}

const isOperationalKind = (kind: UsageReportKind): kind is 'slo' | 'incident' =>
    kind === 'slo' || kind === 'incident'

function iso(value: DateLike): string {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

function daysOf(range: UsageRange): number {
    return range === '7d' ? 7 : range === '90d' ? 90 : 30
}

function round(value: number, places = 6): number {
    if (!Number.isFinite(value)) return 0
    const factor = 10 ** places
    return Math.round(value * factor) / factor
}

function toCpuHours(coreSeconds: number): number {
    return coreSeconds / 3600
}

function toMemoryGibHours(byteSeconds: number): number {
    return byteSeconds / (1024 ** 3 * 3600)
}

/** One series from metering buckets, selecting the value each bucket contributes. */
function meteringSeries(
    buckets: readonly MeteringBucket[],
    select: (bucket: MeteringBucket) => number
): { times: string[]; values: number[] } | null {
    if (buckets.length === 0) return null
    const byTime = new Map<number, number>()
    for (const bucket of buckets) {
        const at = new Date(bucket.bucketStart).getTime()
        byTime.set(at, (byTime.get(at) ?? 0) + select(bucket))
    }
    const times = [...byTime.keys()].sort((a, b) => a - b)
    return {
        times: times.map((time) => new Date(time).toISOString()),
        values: times.map((time) => byTime.get(time) ?? 0),
    }
}

type MeteringGroupUsage = {
    name: string
    cpuCoreSeconds: number
    memoryByteSeconds: number
    egressBytes: number
    storageBytes: number | null
    runningReplicas: number | null
}

/** Fold metering buckets into project-level rows, matching identity's group key. */
function meteringByProject(
    buckets: readonly MeteringBucket[],
    projectNames: ReadonlyMap<string, string>
): Map<string, MeteringGroupUsage> {
    const byProject = new Map<string, MeteringGroupUsage>()
    for (const bucket of buckets) {
        const name =
            projectNames.get(bucket.projectId) ??
            bucket.projectName ??
            bucket.projectId
        const row = byProject.get(bucket.projectId) ?? {
            name,
            cpuCoreSeconds: 0,
            memoryByteSeconds: 0,
            egressBytes: 0,
            storageBytes: null,
            runningReplicas: null,
        }
        row.cpuCoreSeconds += bucket.cpuCoreSeconds
        row.memoryByteSeconds += bucket.memoryByteSeconds
        row.egressBytes += bucket.networkTxBytes
        if (bucket.storageBytesMax !== null) {
            row.storageBytes =
                row.storageBytes === null
                    ? bucket.storageBytesMax
                    : Math.max(row.storageBytes, bucket.storageBytesMax)
        }
        row.runningReplicas =
            row.runningReplicas === null
                ? bucket.runningReplicasMax
                : Math.max(row.runningReplicas, bucket.runningReplicasMax)
        byProject.set(bucket.projectId, row)
    }
    return byProject
}

/** Which screen kind a stored configuration's metric selection answers. */
function kindOf(metrics: readonly string[]): UsageReportKind | null {
    if (metrics.includes('resourceUsage')) return 'usage'
    if (metrics.includes('deploymentAnalytics')) return 'deployments'
    if (metrics.includes('userActivity')) return 'audit'
    return null
}

function toReport(row: ReportRow): UsageReport {
    return {
        id: row.id,
        name: row.name,
        kind: null,
        status: row.status,
        format: row.format,
        sizeBytes: row.size ?? null,
        createdAt: row.generatedAt === undefined ? null : iso(row.generatedAt),
        periodStart: iso(row.period.start),
        periodEnd: iso(row.period.end),
    }
}

/** A generated operational report, as the screen's common report list states it. */
function toOperationalReport(row: OperationalReportView): UsageReport {
    return {
        id: row.id,
        name: row.title,
        kind: row.kind,
        status: row.status,
        format: row.format,
        sizeBytes: row.sizeBytes,
        createdAt: row.createdAt,
        periodStart: row.periodStart,
        periodEnd: row.periodEnd,
    }
}

function periodOf(
    range: UsageRange,
    now: Date
): { readonly start: Date; readonly end: Date } {
    return {
        start: new Date(now.getTime() - daysOf(range) * DAY_MS),
        end: now,
    }
}

function operationalTitle(
    kind: 'slo' | 'incident',
    period: { readonly start: Date; readonly end: Date }
): string {
    return `${NAME[kind]} — ${period.start.toISOString().slice(0, 10)} to ${period.end.toISOString().slice(0, 10)}`
}

function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function byteLength(text: string): number {
    return new TextEncoder().encode(text).length
}

/** Newest first; a report with no generation time (still running) sorts last. */
function byCreatedAtDesc(left: UsageReport, right: UsageReport): number {
    const a = left.createdAt ?? ''
    const b = right.createdAt ?? ''
    return b.localeCompare(a)
}

function toSchedule(config: ConfigRow): UsageSchedule {
    return {
        id: config.id,
        name: config.name,
        kind: kindOf(config.metrics),
        cadence: config.schedule === 'none' ? null : config.schedule,
        enabled: config.schedule !== 'none',
        recipients: [...(config.recipients ?? [])],
        format: config.format === 'pdf' ? 'pdf' : 'csv',
        lastDelivery:
            config.lastDelivery === undefined || config.lastDelivery === null
                ? null
                : {
                      status: config.lastDelivery.status,
                      at: iso(config.lastDelivery.at),
                      periodStart: iso(config.lastDelivery.periodStart),
                      periodEnd: iso(config.lastDelivery.periodEnd),
                      recipients: [...config.lastDelivery.recipients],
                      format: config.lastDelivery.format,
                      error: config.lastDelivery.error,
                  },
        createdAt: iso(config.createdAt),
        updatedAt: iso(config.updatedAt),
    }
}

/**
 * The usage screen: consumption, the by-group breakdown, stored reports and their schedules.
 *
 * ── WHY EVERY LEG IS OPTIONAL ───────────────────────────────────────────────
 * A dead reports service must not hide the consumption series, and a role that cannot
 * read schedules must still see the figures. A leg that fails is `notChecked`, a leg that
 * is refused is `denied`; both leave their block empty, never healthy.
 *
 * ── WHY SOME FIGURES ARE STILL NULL ────────────────────────────────────────
 * Runtime metering now records CPU-hours, memory GiB-hours, egress and per-service
 * storage, so those replace the old nulls — but only when a sample exists. A runtime
 * with `sampleCount: 0` (no collector yet, or the read failed) leaves the figure null,
 * never zero. The deployment analytics leg is unchanged and still supplies releases.
 *
 * ── WHY A MUTATION ANSWERS THE NEW STATE ───────────────────────────────────
 * Identity owns the identity-backed kinds (what a configuration stores, what its
 * generation includes); the BFF owns the SLO and incident kinds, which it renders
 * from the evidence it composes. Each side returns what the screen needs to redraw.
 */
class UsageServiceImpl {
    screen(range: UsageRange, isOperator: boolean) {
        return Effect.gen(function* () {
            const clients = yield* UsageClientsPort
            const reports = yield* OperationalReportRepository
            const analytics = clients.bindEffect('identity', analyticsContract)
            const runtime = clients.bindEffect(
                'runtime',
                runtimeMeteringContract
            )
            const projects = clients.bindEffect('project', projectContract)
            const outcomes = newOutcomes<UsageSource>()

            const [
                metrics,
                reportsPage,
                configsPage,
                metering,
                projectPage,
                operationalReports,
            ] = yield* Effect.all(
                [
                    attempt(
                        outcomes,
                        'deployments',
                        analytics.getDeploymentMetrics({
                            query: {
                                timeRange: range,
                                granularity: 'day',
                                groupBy: 'project',
                            },
                        })
                    ),
                    attempt(
                        outcomes,
                        'reports',
                        analytics.listReports({
                            query: { limit: 100, offset: 0 },
                        })
                    ),
                    attempt(
                        outcomes,
                        'schedules',
                        analytics.listReportConfigs({
                            query: { limit: 100, offset: 0 },
                        })
                    ),
                    // Metering is a separate source; its failure leaves the
                    // measured figures null, exactly as they were before it
                    // existed. It is not folded into `notChecked` because the
                    // usage source enum predates this leg.
                    runtime
                        .get({ query: { range } })
                        .pipe(Effect.catch(() => Effect.succeed(null))),
                    projects
                        .list({ query: { limit: 100, offset: 0 } })
                        .pipe(Effect.catch(() => Effect.succeed(null))),
                    // The BFF's own SLO/incident reports share the `reports`
                    // source: a failed local read means the list is partial,
                    // which is the same next step ("try again"). A session
                    // outside the operations roles does not read this block at
                    // all; it is platform-wide evidence.
                    isOperator
                        ? attempt(outcomes, 'reports', reports.list(100))
                        : Effect.succeed(null),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const points: readonly DeploymentPoint[] =
                metrics === null ? [] : metrics.data
            const breakdown: readonly BreakdownEntry[] =
                metrics?.breakdown ?? []
            const releases =
                metrics === null
                    ? null
                    : points.reduce(
                          (sum, point) => sum + point.deploymentsCount,
                          0
                      )

            // Without the project list we cannot tell which metering rows this
            // caller may see, so we leave the measured figures null rather than
            // expose every project's consumption.
            const projectNames = new Map<string, string>(
                (projectPage?.data ?? []).map((project) => [
                    project.id,
                    project.name,
                ])
            )
            const buckets: readonly MeteringBucket[] =
                metering === null || projectPage === null
                    ? []
                    : metering.buckets.filter((bucket) =>
                          projectNames.has(bucket.projectId)
                      )
            const measured = buckets.length > 0
            const cpuCoreSeconds = buckets.reduce(
                (sum, bucket) => sum + bucket.cpuCoreSeconds,
                0
            )
            const memoryByteSeconds = buckets.reduce(
                (sum, bucket) => sum + bucket.memoryByteSeconds,
                0
            )
            const egressBytes = buckets.reduce(
                (sum, bucket) => sum + bucket.networkTxBytes,
                0
            )
            const meteringGroups = meteringByProject(buckets, projectNames)
            const byGroup = new Map<string, UsageGroupRow>()
            for (const entry of breakdown) {
                byGroup.set(entry.key, {
                    key: entry.key,
                    name: entry.key,
                    cpuHours: null,
                    memoryGibHours: null,
                    storageBytes: null,
                    egressBytes: null,
                    releases: entry.deploymentsCount,
                    rollbacks: entry.rollbackCount,
                })
            }
            for (const usage of meteringGroups.values()) {
                const existing = byGroup.get(usage.name)
                byGroup.set(usage.name, {
                    key: usage.name,
                    name: usage.name,
                    cpuHours: round(toCpuHours(usage.cpuCoreSeconds)),
                    memoryGibHours: round(
                        toMemoryGibHours(usage.memoryByteSeconds)
                    ),
                    storageBytes: usage.storageBytes,
                    egressBytes: round(usage.egressBytes, 0),
                    releases: existing?.releases ?? null,
                    rollbacks: existing?.rollbacks ?? 0,
                })
            }

            const screen: UsageScreen = {
                range,
                figures: {
                    cpuHours: measured
                        ? round(toCpuHours(cpuCoreSeconds))
                        : null,
                    memoryGibHours: measured
                        ? round(toMemoryGibHours(memoryByteSeconds))
                        : null,
                    egressBytes: measured ? round(egressBytes, 0) : null,
                    releases,
                },
                series: {
                    cpu: measured
                        ? meteringSeries(
                              buckets,
                              (bucket) => bucket.cpuCoreSeconds / 3600
                          )
                        : null,
                    memory: measured
                        ? meteringSeries(buckets, (bucket) =>
                              toMemoryGibHours(bucket.memoryByteSeconds)
                          )
                        : null,
                    egress: measured
                        ? meteringSeries(
                              buckets,
                              (bucket) => bucket.networkTxBytes
                          )
                        : null,
                    releases:
                        metrics === null
                            ? null
                            : {
                                  times: points.map((point) =>
                                      iso(point.timestamp)
                                  ),
                                  values: points.map(
                                      (point) => point.deploymentsCount
                                  ),
                              },
                },
                groups: [...byGroup.values()],
                reports: [
                    ...(operationalReports ?? []).map(toOperationalReport),
                    ...(reportsPage === null
                        ? []
                        : reportsPage.data.map(toReport)),
                ].sort(byCreatedAtDesc),
                schedules:
                    configsPage === null
                        ? []
                        : configsPage.data.map(toSchedule),
                notChecked: [...new Set(outcomes.notChecked)].sort(),
                denied: [...new Set(outcomes.denied)].sort(),
                generatedAt: new Date().toISOString(),
            }
            return screen
        })
    }

    /**
     * Read the SLO evidence exactly as the SLO panel composes it.
     *
     * The two repository reads are the same ones `PlatformMetricsService.snapshot()`
     * uses for its `slo` block; calling them directly avoids fanning out to fleet,
     * runtime and identity just to render a report. A read failure propagates so the
     * generator can store a `failed` report instead of an empty one.
     */
    private sloSummary(
        now: Date
    ): Effect.Effect<
        PlatformSloSummary,
        unknown,
        | PlatformMetricsRepository
        | PlatformSecret
        | ServiceClients
    > {
        return Effect.gen(function* () {
            const repository = yield* PlatformMetricsRepository
            const [services, projects] = yield* Effect.all(
                [
                    repository.serviceProbeSlo(now),
                    repository.projectDeploymentSlo(now),
                ] as const,
                { concurrency: 2 }
            )
            return toPlatformSloSummary({ services, projects, now })
        })
    }

    /**
     * The incidents that overlap the report period.
     *
     * `since: null` reads the whole ledger, because an outage that opened before the
     * period and is still open belongs in the report. Generations are filtered by
     * overlap after the fold; paging is bounded and the report says when it truncated
     * instead of presenting a partial list as complete.
     */
    private readIncidents(period: {
        readonly start: string
        readonly end: string
    }): Effect.Effect<
        {
            incidents: InboxIncident[]
            truncated: boolean
            notChecked: string[]
        },
        unknown,
        | IncidentService
        | IncidentRepository
        | AttentionClientsPort
        | ServiceClients
        | PlatformSecret
    > {
        return Effect.gen(function* () {
            const incidents = yield* IncidentService
            const collected: InboxIncident[] = []
            const notChecked = new Set<string>()
            let more = false
            let offset = 0
            for (let page = 0; page < INCIDENT_REPORT_PAGE_CAP; page += 1) {
                const answer = yield* incidents.list({
                    since: null,
                    limit: INCIDENT_REPORT_PAGE_SIZE,
                    offset,
                })
                for (const item of answer.items) {
                    const overlaps =
                        item.openedAt <= period.end &&
                        (item.closedAt === null ||
                            item.closedAt >= period.start)
                    if (overlaps) collected.push(item)
                }
                for (const source of answer.notChecked) {
                    notChecked.add(source)
                }
                more = answer.meta.hasMore
                if (!more || collected.length >= INCIDENT_REPORT_CAP) break
                offset += answer.meta.limit
            }
            return {
                incidents: collected.slice(0, INCIDENT_REPORT_CAP),
                truncated: more || collected.length > INCIDENT_REPORT_CAP,
                notChecked: [...notChecked].sort(),
            }
        })
    }

    /** The SLO or incident document for this period, from a live read. */
    private operationalDocument(input: {
        readonly kind: 'slo' | 'incident'
        readonly title: string
        readonly generatedAt: string
        readonly period: { readonly start: string; readonly end: string }
        readonly now: Date
    }): Effect.Effect<
        ReportBuild,
        never,
        | PlatformMetricsRepository
        | IncidentService
        | IncidentRepository
        | AttentionClientsPort
        | PlatformSecret
        | ServiceClients
    > {
        const fail = (error: unknown): ReportBuild => ({
            ok: false,
            reason: reasonOf(error),
        })
        if (input.kind === 'slo') {
            return this.sloSummary(input.now).pipe(
                Effect.match({
                    onFailure: fail,
                    onSuccess: (summary): ReportBuild => ({
                        ok: true,
                        document: buildSloReport({
                            title: input.title,
                            generatedAt: input.generatedAt,
                            period: input.period,
                            summary,
                        }),
                    }),
                })
            )
        }
        return this.readIncidents(input.period).pipe(
            Effect.match({
                onFailure: fail,
                onSuccess: (read): ReportBuild => ({
                    ok: true,
                    document: buildIncidentReport({
                        title: input.title,
                        generatedAt: input.generatedAt,
                        period: input.period,
                        incidents: read.incidents,
                        truncated: read.truncated,
                        notChecked: read.notChecked,
                    }),
                }),
            })
        )
    }

    /** Generate and store a BFF-owned SLO/incident report; never reuse an earlier row. */
    private generateOperationalReport(
        userId: string,
        input: {
            readonly kind: 'slo' | 'incident'
            readonly range: UsageRange
            readonly format: 'csv' | 'json'
        }
    ): Effect.Effect<
        { reportId: string; status: 'completed' | 'failed'; message: string },
        unknown,
        | OperationalReportRepository
        | PlatformMetricsRepository
        | IncidentService
        | IncidentRepository
        | AttentionClientsPort
        | PlatformSecret
        | ServiceClients
    > {
        return Effect.gen({ self: this }, function* () {
            const now = new Date()
            const period = periodOf(input.range, now)
            const generatedAt = now.toISOString()
            const title = operationalTitle(input.kind, period)
            const periodText = {
                start: period.start.toISOString(),
                end: period.end.toISOString(),
            }
            const built = yield* this.operationalDocument({
                kind: input.kind,
                title,
                generatedAt,
                period: periodText,
                now,
            })
            const content = built.ok
                ? renderOperationalReport(input.format, built.document)
                : null
            const reports = yield* OperationalReportRepository
            const row = yield* reports.insert({
                kind: input.kind,
                format: input.format,
                status: built.ok ? 'completed' : 'failed',
                title,
                periodStart: period.start,
                periodEnd: period.end,
                content,
                sizeBytes: content === null ? null : byteLength(content),
                generatedBy: userId,
                error: built.ok ? null : built.reason,
            })
            return {
                reportId: row.id,
                status: row.status,
                message: built.ok
                    ? 'Report generated from live evidence for its period.'
                    : `Report generation failed: ${built.reason}`,
            }
        })
    }

    generateReport(
        userId: string,
        input: {
            kind: UsageReportKind
            range: UsageRange
            format: 'csv' | 'json'
        },
        isOperator: boolean
    ) {
        return Effect.gen({ self: this }, function* () {
            const kind = input.kind
            if (isOperationalKind(kind)) {
                if (!isOperator) {
                    return yield* new Forbidden({
                        reason: OPERATIONAL_REPORT_REASON,
                    })
                }
                return yield* this.generateOperationalReport(userId, {
                    kind,
                    range: input.range,
                    format: input.format,
                })
            }
            const clients = yield* UsageClientsPort
            const end = new Date()
            const start = new Date(end.getTime() - daysOf(input.range) * DAY_MS)
            const sections = SECTIONS[kind]
            const answer = yield* clients
                .bindEffect('identity', analyticsContract)
                .generateReport({
                    period: { start, end },
                    ...sections,
                    includeApplicationMetrics: false,
                    includeDatabaseMetrics: false,
                    includeServiceHealth: false,
                    format: input.format,
                })
            return {
                reportId: answer.reportId,
                status: answer.status,
                message: answer.message,
            }
        })
    }

    deleteReport(reportId: string, isOperator: boolean) {
        return Effect.gen(function* () {
            const reports = yield* OperationalReportRepository
            const local = yield* reports.find(reportId)
            if (local !== null) {
                if (!isOperator) {
                    return yield* new Forbidden({
                        reason: OPERATIONAL_REPORT_REASON,
                    })
                }
                const deleted = yield* reports.delete(local.id)
                return { deleted }
            }
            const clients = yield* UsageClientsPort
            const answer = yield* clients
                .bindEffect('identity', analyticsContract)
                .deleteReport({ params: { reportId } })
            return { deleted: answer.success }
        })
    }

    reportFile(reportId: string, isOperator: boolean) {
        return Effect.gen(function* () {
            const reports = yield* OperationalReportRepository
            const local = yield* reports.find(reportId)
            if (local !== null) {
                if (!isOperator) {
                    return yield* new Forbidden({
                        reason: OPERATIONAL_REPORT_REASON,
                    })
                }
                if (local.status !== 'completed' || local.content === null) {
                    return yield* new UsageReportNotReadyError({
                        reportId,
                        reason:
                            local.error ??
                            'The report has no stored content to download.',
                    })
                }
                return {
                    filename: reportFilename({
                        title: local.title,
                        format: local.format,
                        generatedAt: local.createdAt,
                    }),
                    mediaType:
                        local.format === 'csv'
                            ? 'text/csv; charset=utf-8'
                            : 'application/json; charset=utf-8',
                    text: local.content,
                }
            }
            const clients = yield* UsageClientsPort
            const file = yield* clients
                .bindEffect('identity', analyticsContract)
                .getReportContent({ params: { reportId } })
            const text = yield* Effect.tryPromise(() => file.text())
            return {
                filename: file.name,
                mediaType: file.type || 'application/octet-stream',
                text,
            }
        })
    }

    createSchedule(input: {
        kind: IdentityReportKind
        cadence: 'weekly' | 'monthly'
        recipient: string
        format?: 'csv' | 'pdf'
    }) {
        return Effect.gen(function* () {
            const clients = yield* UsageClientsPort
            const config = yield* clients
                .bindEffect('identity', analyticsContract)
                .createReportConfig({
                    name: NAME[input.kind],
                    metrics: [...METRICS[input.kind]],
                    schedule: input.cadence,
                    recipients: [input.recipient],
                    format: input.format ?? 'csv',
                })
            return toSchedule(config)
        })
    }

    updateSchedule(input: {
        id: string
        enabled: boolean
        cadence?: 'weekly' | 'monthly'
    }) {
        return Effect.gen(function* () {
            const clients = yield* UsageClientsPort
            const config = yield* clients
                .bindEffect('identity', analyticsContract)
                .updateReportConfig({
                    params: { configId: input.id },
                    body: {
                        schedule: input.enabled
                            ? (input.cadence ?? 'monthly')
                            : 'none',
                    },
                })
            return toSchedule(config)
        })
    }

    deleteSchedule(id: string) {
        return Effect.gen(function* () {
            const clients = yield* UsageClientsPort
            const answer = yield* clients
                .bindEffect('identity', analyticsContract)
                .deleteReportConfig({ params: { configId: id } })
            return { deleted: answer.success }
        })
    }
}

export type UsageServiceShape = UsageServiceImpl

export class UsageService extends Context.Service<
    UsageService,
    UsageServiceShape
>()('bff/UsageService') {
    static readonly live = UsageServiceImpl
}
