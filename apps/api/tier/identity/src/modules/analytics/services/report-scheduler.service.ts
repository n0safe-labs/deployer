import { Cause, Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { ApiEnvironment } from '@deployer/shared/config/env/env.module'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { ServiceClients } from '@deployer/shared/server'

import { renderReportFile } from '../domain/analytics/analytics.report-render'
import { reportIsDue, type ReportPeriod } from '../domain/analytics/analytics.schedule'
import {
    AnalyticsRepository,
    type AnalyticsRepositoryShape,
    type ReportConfigRow,
} from '../repositories/analytics.repository'

import {
    AnalyticsService,
    type AnalyticsServiceShape,
} from './analytics.service'
import {
    ReportDeliveryPort,
    type ReportDeliveryPortShape,
} from './report-delivery.service'

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000
/** A claim older than this belongs to a worker that died; the period becomes retryable. */
const STALE_CLAIM_MS = 30 * 60 * 1000

export type ReportScheduleTickResult = {
    readonly delivered: number
    readonly failed: number
    readonly skipped: number
}

export type ReportSchedulerRequirements =
    | AnalyticsService
    | AnalyticsRepository
    | ReportDeliveryPort
    | DatabasePort
    | ApiEnvironment
    | PlatformSecret
    | ServiceClients

export type ReportSchedulerShape =
    ServiceLifecycleShape<ReportSchedulerRequirements> & {
        readonly runDue: (
            now?: Date
        ) => Effect.Effect<
            ReportScheduleTickResult,
            never,
            ReportSchedulerRequirements
        >
    }

export type ReportSchedulerOptions = {
    readonly now?: () => Date
    readonly intervalMs?: number
}

function day(value: Date): string {
    return value.toISOString().slice(0, 10)
}

function sectionsOf(config: ReportConfigRow): {
    includeResourceUsage: boolean
    includeDeploymentAnalytics: boolean
    includeUserActivity: boolean
    includeApplicationMetrics: boolean
    includeDatabaseMetrics: boolean
    includeServiceHealth: boolean
} {
    const has = (name: string) => config.metrics.includes(name)
    return {
        includeResourceUsage: has('resourceUsage'),
        includeDeploymentAnalytics: has('deploymentAnalytics'),
        includeUserActivity: has('userActivity'),
        includeApplicationMetrics: has('applicationMetrics'),
        includeDatabaseMetrics: has('databaseMetrics'),
        includeServiceHealth: has('serviceHealth'),
    }
}

function messageOf(cause: unknown): string {
    const text =
        cause instanceof Error
            ? cause.message
            : String(Cause.isCause(cause) ? Cause.squash(cause) : cause)
    const cleaned = text
        .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s"'`]+/gi, '$1***')
        .replace(
            /\b(password|passwd|secret|token|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi,
            '$1=***'
        )
        .replace(/\s+/g, ' ')
        .trim()
    return cleaned.length > 500 ? `${cleaned.slice(0, 500)}…` : cleaned
}

/**
 * The scheduled-report worker.
 *
 * ── ONE CLAIM PER (CONFIG, PERIOD) ─────────────────────────────────────────
 * The worker writes a `claimed` delivery row BEFORE it renders or sends. The
 * unique index rejects a second claim, so a restart, a second replica or an
 * overlapping tick cannot mail the same period twice. The claim is closed with
 * `delivered` or `failed` and the report id it produced.
 *
 * ── IT NEVER THROWS A TICK ─────────────────────────────────────────────────
 * A schedule that fails (SMTP down, generation error) is recorded as a failed
 * delivery and the next schedule is still processed. A worker that crashed on
 * the first bad configuration would silently stop every other report.
 */
export class ReportScheduler extends Context.Service<
    ReportScheduler,
    ReportSchedulerShape
>()('identity/ReportScheduler') {
    static readonly live = class ReportSchedulerImpl implements ReportSchedulerShape {
        constructor(private readonly options: ReportSchedulerOptions = {}) {}

        onModuleInit(): Effect.Effect<void> {
            return Effect.void
        }

        run(): Effect.Effect<void, unknown, ReportSchedulerRequirements> {
            const intervalMs = this.options.intervalMs ?? DEFAULT_INTERVAL_MS
            return Effect.gen({ self: this }, function* () {
                yield* Effect.logInfo(
                    `Report scheduler started (intervalMs: ${String(intervalMs)})`
                )
                yield* Effect.forever(
                    this.runDue().pipe(Effect.andThen(Effect.sleep(intervalMs)))
                )
            })
        }

        runDue(nowInput?: Date): ReturnType<ReportSchedulerShape['runDue']> {
            const startedMs = Date.now()
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AnalyticsRepository
                const analytics = yield* AnalyticsService
                const delivery = yield* ReportDeliveryPort
                const now = nowInput ?? this.options.now?.() ?? new Date()

                // A worker that died mid-send left a claim nothing can close. Only an
                // old claim is removed; a live one may still be sending.
                yield* repository.deleteStaleClaims(
                    new Date(now.getTime() - STALE_CLAIM_MS)
                )

                const configs = yield* repository.listScheduledReportConfigs()
                const results = yield* Effect.forEach(
                    configs,
                    (config) =>
                        this.processConfig(
                            config,
                            now,
                            repository,
                            analytics,
                            delivery
                        ),
                    { concurrency: 1 }
                )

                const result = results.reduce<ReportScheduleTickResult>(
                    (total, outcome) => ({
                        delivered:
                            total.delivered +
                            (outcome === 'delivered' ? 1 : 0),
                        failed:
                            total.failed + (outcome === 'failed' ? 1 : 0),
                        skipped:
                            total.skipped + (outcome === 'skipped' ? 1 : 0),
                    }),
                    { delivered: 0, failed: 0, skipped: 0 }
                )
                if (
                    result.delivered + result.failed + result.skipped >
                    0
                ) {
                    yield* Effect.logInfo(
                        `Scheduled report tick completed (delivered: ${String(result.delivered)}, failed: ${String(result.failed)}, skipped: ${String(result.skipped)}, durationMs: ${String(Date.now() - startedMs)})`
                    )
                }
                return result
            }).pipe(
                // A tick that cannot even read the configuration list is a failed tick,
                // not a dead worker: the next interval retries it.
                Effect.catchCause((cause) =>
                    Cause.hasInterrupts(cause)
                        ? Effect.failCause(cause as Cause.Cause<never>)
                        : Effect.gen(function* () {
                              yield* Effect.logWarning(
                                  `Scheduled report tick failed: ${messageOf(cause)}`
                              )
                              const result = {
                                  delivered: 0,
                                  failed: 0,
                                  skipped: 0,
                              }
                              yield* Effect.logInfo(
                                  `Scheduled report tick completed (delivered: 0, failed: 0, skipped: 0, durationMs: ${String(Date.now() - startedMs)}, errors: 1)`
                              )
                              return result
                          })
                )
            )
        }

        private processConfig(
            config: ReportConfigRow,
            now: Date,
            repository: AnalyticsRepositoryShape,
            analytics: AnalyticsServiceShape,
            delivery: ReportDeliveryPortShape
        ): Effect.Effect<
            'delivered' | 'failed' | 'skipped',
            never,
            | AnalyticsRepository
            | DatabasePort
            | ApiEnvironment
            | PlatformSecret
            | ServiceClients
        > {
            return Effect.gen(function* () {
                const latest = yield* repository.latestDelivery(config.id)
                const period = reportIsDue({
                    cadence: config.schedule,
                    createdAt: config.createdAt,
                    now,
                    lastDeliveredPeriodStart: latest?.periodStart ?? null,
                })
                if (period === null) return 'skipped' as const

                const recipients = config.recipients.filter(
                    (address) => address.trim() !== ''
                )
                const format = config.format === 'pdf' ? 'pdf' : 'csv'
                const claim = yield* repository.insertDelivery({
                    configId: config.id,
                    reportId: null,
                    status: 'claimed',
                    periodStart: period.start,
                    periodEnd: period.end,
                    recipients,
                    format,
                    sizeBytes: 0,
                })
                // Another worker (or an earlier tick) already owns this period.
                if (claim === null) return 'skipped' as const

                const outcome = yield* selfAttempt(
                    config,
                    period,
                    format,
                    recipients,
                    analytics,
                    delivery,
                    repository
                )
                yield* repository.completeDelivery(claim.id, outcome)
                if (outcome.status === 'failed') {
                    yield* Effect.logWarning(
                        `Scheduled report ${config.id} failed: ${messageOf(outcome.errorMessage ?? 'The report could not be delivered.')}`
                    )
                }
                return outcome.status
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Scheduled report ${config.id} failed: ${messageOf(cause)}`
                    ).pipe(Effect.as('failed' as const))
                )
            )
        }
    }
}

/**
 * Render, send and describe one claimed period.
 *
 * The return is the ledger's closing state; it never fails, because a failed
 * schedule must still be recordable.
 */
function selfAttempt(
    config: ReportConfigRow,
    period: ReportPeriod,
    format: 'csv' | 'pdf',
    recipients: readonly string[],
    analytics: AnalyticsServiceShape,
    delivery: ReportDeliveryPortShape,
    repository: AnalyticsRepositoryShape
): Effect.Effect<
    {
        status: 'delivered' | 'failed'
        reportId: string | null
        sizeBytes: number
        attempts: number
        errorMessage: string | null
    },
    never,
    | AnalyticsRepository
    | DatabasePort
    | ApiEnvironment
    | PlatformSecret
    | ServiceClients
> {
    return Effect.gen(function* () {
        const report = yield* analytics.generateReport({
            period,
            ...sectionsOf(config),
            // Generation stores JSON content; the delivery renders the declared file
            // from that content, so the stored row can be downloaded later too.
            format: 'csv',
            configId: config.id,
        })
        const rendered = renderReportFile({
            format,
            content: report.content,
            title: config.name,
            baseName: `report-${day(period.start)}-${day(period.end)}`,
        })
        yield* repository.updateReportRendering(
            report.id,
            format,
            rendered.sizeBytes
        )

        const body =
            format === 'pdf'
                ? `${config.name}\nPeriod ${day(period.start)} → ${day(period.end)}\n\nA ${String(rendered.sizeBytes)}-byte PDF report is stored in Usage → Reports and is available for download.\n`
                : rendered.text
        const answer = yield* delivery.send({
            recipients,
            subject: `${config.name} — ${day(period.start)} → ${day(period.end)}`,
            text: body,
            filename: rendered.filename,
            format,
        })
        return {
            status: answer.delivered
                ? ('delivered' as const)
                : ('failed' as const),
            reportId: report.id,
            sizeBytes: rendered.sizeBytes,
            attempts: 1,
            errorMessage: answer.delivered
                ? null
                : (answer.error ?? 'The report could not be delivered.'),
        }
    }).pipe(
        Effect.catchCause((cause) =>
            Effect.succeed({
                status: 'failed' as const,
                reportId: null,
                sizeBytes: 0,
                attempts: 1,
                errorMessage: messageOf(cause),
            })
        )
    )
}
