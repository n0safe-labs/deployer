import { Effect, Fiber, Logger } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ApiEnvironment } from '@deployer/shared/config/env/env.module'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ServiceClients } from '@deployer/shared/server'

import { AnalyticsRepository } from '../repositories/analytics.repository'

import { AnalyticsService } from './analytics.service'
import { ReportDeliveryPort } from './report-delivery.service'
import { ReportScheduler } from './report-scheduler.service'

const NOW = new Date('2026-12-08T12:00:00.000Z')

const CONFIG = {
    id: 'config-1',
    name: 'Weekly deployments',
    description: null,
    metrics: ['deploymentAnalytics'],
    schedule: 'weekly',
    format: 'pdf',
    recipients: ['ops@example.com'],
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: new Date('2026-11-01T00:00:00.000Z'),
}

function captureLogs() {
    const logs: { readonly level: string; readonly message: string }[] = []
    const logger = Logger.make<unknown, undefined>(({ logLevel, message }) => {
        const parts = Array.isArray(message) ? message : [message]
        logs.push({
            level: String(logLevel),
            message: parts.map(String).join(' '),
        })
    })
    return { logs, logger }
}

function setup(
    options: { format?: string; intervalMs?: number } = {}
) {
    let latest: unknown = null
    let claims = 0
    const { logs, logger } = captureLogs()

    const repository = {
        deleteStaleClaims: vi.fn(() => Effect.succeed(0)),
        listScheduledReportConfigs: vi.fn(() =>
            Effect.succeed([{ ...CONFIG, format: options.format ?? 'pdf' }])
        ),
        latestDelivery: vi.fn(() => Effect.succeed(latest)),
        insertDelivery: vi.fn(() => {
            if (latest !== null) return Effect.succeed(null)
            claims += 1
            return Effect.succeed({
                id: `claim-${String(claims)}`,
                configId: CONFIG.id,
                reportId: null,
                status: 'claimed',
                periodStart: new Date('2026-11-30T00:00:00.000Z'),
                periodEnd: new Date('2026-12-07T00:00:00.000Z'),
                recipients: CONFIG.recipients,
                format: options.format ?? 'pdf',
                sizeBytes: 0,
                attempts: 1,
                errorMessage: null,
                deliveredAt: null,
                createdAt: NOW,
            })
        }),
        completeDelivery: vi.fn(
            (
                _id: string,
                result: {
                    status: 'delivered' | 'failed'
                    reportId: string | null
                    sizeBytes: number
                    attempts: number
                    errorMessage: string | null
                }
            ) => {
                latest = {
                    id: 'claim-1',
                    configId: CONFIG.id,
                    reportId: result.reportId,
                    status: result.status,
                    periodStart: new Date('2026-11-30T00:00:00.000Z'),
                    periodEnd: new Date('2026-12-07T00:00:00.000Z'),
                    recipients: CONFIG.recipients,
                    format: options.format ?? 'pdf',
                    sizeBytes: result.sizeBytes,
                    attempts: result.attempts,
                    errorMessage: result.errorMessage,
                    deliveredAt: nowOf(result),
                    createdAt: NOW,
                }
                return Effect.succeed(latest)
            }
        ),
        updateReportRendering: vi.fn(() => Effect.succeed(undefined)),
    }

    function nowOf(result: { status: 'delivered' | 'failed' }) {
        return result.status === 'delivered' ? NOW : null
    }

    const report = {
        id: 'report-1',
        name: 'Analytics report',
        status: 'completed',
        generatedAt: NOW,
        periodStart: new Date('2026-11-30T00:00:00.000Z'),
        periodEnd: new Date('2026-12-07T00:00:00.000Z'),
        format: 'pdf',
        sizeBytes: 100,
        content: {
            deploymentAnalytics: [{ deploymentsCount: 3 }],
        },
        sections: ['deploymentAnalytics'],
        errorMessage: null,
        configId: CONFIG.id,
    }
    const analytics = {
        generateReport: vi.fn(() => Effect.succeed(report)),
    }
    const delivery = {
        send: vi.fn(() =>
            Effect.succeed({
                delivered: true,
                statusCode: 250,
                error: null,
                permanent: false,
            })
        ),
    }
    const scheduler = new ReportScheduler.live({
        intervalMs: options.intervalMs,
    })

    const run = () =>
        Effect.runPromise(
            scheduler
                .runDue(NOW)
                .pipe(
                    Effect.provideService(
                        AnalyticsRepository,
                        repository as never
                    ),
                    Effect.provideService(AnalyticsService, analytics as never),
                    Effect.provideService(
                        ReportDeliveryPort,
                        delivery as never
                    ),
                    Effect.provideService(DatabasePort, {} as never),
                    Effect.provideService(ApiEnvironment, {} as never),
                    Effect.provideService(PlatformSecret, {
                        get: () => Effect.succeed('platform-secret'),
                        accepted: () => Effect.succeed([]),
                    } as never),
                    Effect.provideService(ServiceClients, {
                        systemActorEffectFor: () => ({}),
                    } as never),
                    Effect.provide(Logger.layer([logger]))
                )
        )

    const runLoop = async (ms = 30) => {
        const fiber = Effect.runFork(
            scheduler.run().pipe(
                Effect.provideService(AnalyticsRepository, repository as never),
                Effect.provideService(AnalyticsService, analytics as never),
                Effect.provideService(ReportDeliveryPort, delivery as never),
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(ApiEnvironment, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never),
                Effect.provideService(ServiceClients, {
                    systemActorEffectFor: () => ({}),
                } as never),
                Effect.provide(Logger.layer([logger]))
            ) as unknown as Effect.Effect<void, unknown, never>
        )
        await new Promise((resolve) => setTimeout(resolve, ms))
        await Effect.runPromise(Fiber.interrupt(fiber))
    }

    return { run, runLoop, logs, repository, analytics, delivery }
}

describe('ReportScheduler', () => {
    it('renders, sends and records one scheduled report', async () => {
        const { run, repository, analytics, delivery } = setup()

        const result = await run()

        expect(result.delivered).toBe(1)
        expect(analytics.generateReport).toHaveBeenCalledWith(
            expect.objectContaining({
                configId: CONFIG.id,
                includeDeploymentAnalytics: true,
            })
        )
        expect(delivery.send).toHaveBeenCalledWith(
            expect.objectContaining({
                recipients: CONFIG.recipients,
                format: 'pdf',
                filename: 'report-2026-11-30-2026-12-07.pdf',
            })
        )
        expect(repository.updateReportRendering).toHaveBeenCalledWith(
            'report-1',
            'pdf',
            expect.any(Number)
        )
        expect(repository.completeDelivery).toHaveBeenCalledWith(
            'claim-1',
            expect.objectContaining({
                status: 'delivered',
                reportId: 'report-1',
            })
        )
    })

    it('does not send the same period twice', async () => {
        const { run, analytics, delivery } = setup()

        await run()
        const second = await run()

        expect(second.skipped).toBe(1)
        expect(analytics.generateReport).toHaveBeenCalledTimes(1)
        expect(delivery.send).toHaveBeenCalledTimes(1)
    })

    it('records a failed delivery without throwing the tick', async () => {
        const failing = setupCsvFailure()

        const result = await failing.run()

        expect(result.failed).toBe(1)
        expect(failing.repository.completeDelivery).toHaveBeenCalledWith(
            'claim-1',
            expect.objectContaining({
                status: 'failed',
                errorMessage: 'SMTP is not configured',
            })
        )
    })

    function setupCsvFailure() {
        const base = setup({ format: 'csv' })
        base.delivery.send = vi.fn(() =>
            Effect.succeed({
                delivered: false,
                statusCode: null,
                error: 'SMTP is not configured',
                permanent: true,
            })
        ) as never
        return base
    }

    it('logs the loop start once with its interval and stays quiet on no work', async () => {
        const { runLoop, logs, repository } = setup({ intervalMs: 5 })
        repository.listScheduledReportConfigs.mockImplementation(() =>
            Effect.succeed([])
        )

        await runLoop(30)

        const starts = logs.filter((entry) =>
            entry.message.includes('Report scheduler started')
        )
        expect(starts).toHaveLength(1)
        expect(starts[0]?.level).toBe('Info')
        expect(starts[0]?.message).toContain('intervalMs: 5')
        expect(
            logs.filter((entry) =>
                entry.message.includes('tick completed')
            )
        ).toEqual([])
    })

    it('logs a periodic completion summary after a delivered report', async () => {
        const { run, logs } = setup()

        const result = await run()

        expect(result.delivered).toBe(1)
        const summaries = logs.filter((entry) =>
            entry.message.includes('Scheduled report tick completed')
        )
        expect(summaries).toHaveLength(1)
        expect(summaries[0]?.level).toBe('Info')
        expect(summaries[0]?.message).toContain('delivered: 1')
        expect(summaries[0]?.message).toContain('failed: 0')
        expect(summaries[0]?.message).toContain('skipped: 0')
        expect(summaries[0]?.message).toContain('durationMs:')
        expect(logs.filter((entry) => entry.level === 'Warn')).toEqual([])
    })

    it('stays quiet when a tick has no configured work', async () => {
        const { run, logs, repository } = setup()
        repository.listScheduledReportConfigs.mockImplementation(() =>
            Effect.succeed([])
        )

        const result = await run()

        expect(result).toEqual({ delivered: 0, failed: 0, skipped: 0 })
        expect(logs).toEqual([])
    })

    it('warns once on a failed delivery with a redacted cause and logs the summary', async () => {
        const { run, logs, repository, delivery } = setup()
        delivery.send.mockImplementation(
            () =>
                Effect.fail(
                    new Error('SMTP auth failed token=super-secret')
                ) as never
        )

        const result = await run()

        expect(result).toEqual({ delivered: 0, failed: 1, skipped: 0 })
        const warns = logs.filter((entry) => entry.level === 'Warn')
        expect(warns).toHaveLength(1)
        expect(warns[0]?.message).toContain('Scheduled report config-1 failed')
        expect(warns[0]?.message).toContain('SMTP auth failed')
        expect(warns[0]?.message).not.toContain('super-secret')
        expect(repository.completeDelivery).toHaveBeenCalledWith(
            'claim-1',
            expect.objectContaining({
                status: 'failed',
                errorMessage: expect.stringContaining('SMTP auth failed'),
            })
        )
        const summaries = logs.filter((entry) =>
            entry.message.includes('Scheduled report tick completed')
        )
        expect(summaries).toHaveLength(1)
        expect(summaries[0]?.message).toContain('failed: 1')
    })

    it('warns once on a tick-level failure and still logs a completion summary', async () => {
        const { run, logs, repository } = setup()
        repository.listScheduledReportConfigs.mockImplementation(
            () => Effect.fail(new Error('config list unavailable')) as never
        )

        const result = await run()

        expect(result).toEqual({ delivered: 0, failed: 0, skipped: 0 })
        const warns = logs.filter((entry) => entry.level === 'Warn')
        expect(warns).toHaveLength(1)
        expect(warns[0]?.message).toContain('Scheduled report tick failed')
        expect(warns[0]?.message).toContain('config list unavailable')
        const summaries = logs.filter((entry) =>
            entry.message.includes('Scheduled report tick completed')
        )
        expect(summaries).toHaveLength(1)
        expect(summaries[0]?.message).toContain('durationMs:')
        expect(summaries[0]?.message).toContain('errors: 1')
    })
})
