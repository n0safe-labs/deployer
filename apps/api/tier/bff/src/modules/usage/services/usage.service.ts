import { Context, Effect } from 'effect'

import type {
    UsageGroupRow,
    UsageRange,
    UsageReport,
    UsageReportKind,
    UsageScreen,
    UsageSchedule,
    UsageSource,
} from '@deployer/bff-contracts'
import { analyticsContract } from '@deployer/identity-contracts'
import { projectContract } from '@deployer/project-contracts'
import {
    meteringContract as runtimeMeteringContract,
    type MeteringBucket,
} from '@deployer/runtime-contracts'

import { attempt, newOutcomes } from '../../settings/read-outcome'
import { UsageClientsPort } from '../usage.ports'

type DateLike = Date | string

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
    UsageReportKind,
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
const METRICS: Record<UsageReportKind, readonly string[]> = {
    usage: ['resourceUsage'],
    deployments: ['deploymentAnalytics'],
    audit: ['userActivity'],
}

const NAME: Record<UsageReportKind, string> = {
    usage: 'Resource usage report',
    deployments: 'Releases report',
    audit: 'Access audit report',
}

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
        status: row.status,
        format: row.format,
        sizeBytes: row.size ?? null,
        createdAt: row.generatedAt === undefined ? null : iso(row.generatedAt),
        periodStart: iso(row.period.start),
        periodEnd: iso(row.period.end),
    }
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
 * Identity owns the rules (what a configuration stores, what generation includes). The
 * BFF forwards, reshapes the answer, and returns what the screen needs to redraw itself.
 */
class UsageServiceImpl {
    screen(range: UsageRange) {
        return Effect.gen(function* () {
            const clients = yield* UsageClientsPort
            const analytics = clients.effectFor('identity', analyticsContract)
            const runtime = clients.effectFor(
                'runtime',
                runtimeMeteringContract
            )
            const projects = clients.effectFor('project', projectContract)
            const outcomes = newOutcomes<UsageSource>()

            const [metrics, reportsPage, configsPage, metering, projectPage] =
                yield* Effect.all(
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
                reports:
                    reportsPage === null ? [] : reportsPage.data.map(toReport),
                schedules:
                    configsPage === null
                        ? []
                        : configsPage.data.map(toSchedule),
                notChecked: [...outcomes.notChecked].sort(),
                denied: [...outcomes.denied].sort(),
                generatedAt: new Date().toISOString(),
            }
            return screen
        })
    }

    generateReport(input: {
        kind: UsageReportKind
        range: UsageRange
        format: 'csv' | 'json'
    }) {
        return Effect.gen(function* () {
            const clients = yield* UsageClientsPort
            const end = new Date()
            const start = new Date(end.getTime() - daysOf(input.range) * DAY_MS)
            const sections = SECTIONS[input.kind]
            const answer = yield* clients
                .effectFor('identity', analyticsContract)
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

    deleteReport(reportId: string) {
        return Effect.gen(function* () {
            const clients = yield* UsageClientsPort
            const answer = yield* clients
                .effectFor('identity', analyticsContract)
                .deleteReport({ params: { reportId } })
            return { deleted: answer.success }
        })
    }

    reportFile(reportId: string) {
        return Effect.gen(function* () {
            const clients = yield* UsageClientsPort
            const file = yield* clients
                .effectFor('identity', analyticsContract)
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
        kind: UsageReportKind
        cadence: 'weekly' | 'monthly'
        recipient: string
        format?: 'csv' | 'pdf'
    }) {
        return Effect.gen(function* () {
            const clients = yield* UsageClientsPort
            const config = yield* clients
                .effectFor('identity', analyticsContract)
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
                .effectFor('identity', analyticsContract)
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
                .effectFor('identity', analyticsContract)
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
