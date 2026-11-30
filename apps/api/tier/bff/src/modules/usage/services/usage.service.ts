import { Context, Effect } from 'effect'

import type {
    UsageRange,
    UsageReport,
    UsageReportKind,
    UsageScreen,
    UsageSchedule,
    UsageSource,
} from '@deployer/bff-contracts'
import { analyticsContract } from '@deployer/identity-contracts'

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
        createdAt:
            row.generatedAt === undefined ? null : iso(row.generatedAt),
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
        // Identity stores no output format on a configuration.
        format: null,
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
 * ── WHY THE FIGURES ARE MOSTLY NULL ────────────────────────────────────────
 * Identity records deployment history and a live host reading. It records no CPU-hour,
 * memory-hour, egress or per-project storage history. Those stay `null` so the screen
 * says "Not reported" instead of plotting an invented zero.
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
            const outcomes = newOutcomes<UsageSource>()

            const [metrics, reportsPage, configsPage] = yield* Effect.all(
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

            const screen: UsageScreen = {
                range,
                figures: {
                    cpuHours: null,
                    memoryGibHours: null,
                    egressBytes: null,
                    releases,
                },
                series: {
                    cpu: null,
                    memory: null,
                    egress: null,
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
                groups: breakdown.map((entry) => ({
                    key: entry.key,
                    name: entry.key,
                    cpuHours: null,
                    memoryGibHours: null,
                    storageBytes: null,
                    egressBytes: null,
                    releases: entry.deploymentsCount,
                    rollbacks: entry.rollbackCount,
                })),
                reports:
                    reportsPage === null
                        ? []
                        : reportsPage.data.map(toReport),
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
