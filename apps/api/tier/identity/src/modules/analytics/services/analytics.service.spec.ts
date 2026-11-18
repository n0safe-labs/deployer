import { Cause, Effect, Exit } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@identity/core/database/database.port'

import { AnalyticsReportNotFound } from '../domain/analytics.errors'
import { AnalyticsRepository } from '../repositories/analytics.repository'

import { AnalyticsService } from './analytics.service'

/** Run an Effect and reject with the ORIGINAL failure, so `rejects` assertions read the real error. */
async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

const NOW = new Date('2026-10-27T12:00:00.000Z')
const minutesAgo = (minutes: number) =>
    new Date(NOW.getTime() - minutes * 60_000)

const deployment = (overrides: Record<string, unknown> = {}) => ({
    id: 'd-1',
    serviceId: 's-1',
    status: 'success',
    createdAt: minutesAgo(30),
    deployCompletedAt: minutesAgo(29),
    errorMessage: null,
    ...overrides,
})

function makeRepository() {
    return {
        deploymentsInRange: vi.fn().mockReturnValue(Effect.succeed([])),
        rollbacksInRange: vi.fn().mockReturnValue(Effect.succeed([])),
        serviceRows: vi.fn().mockReturnValue(Effect.succeed([])),
        latestDeploymentPerService: vi
            .fn()
            .mockReturnValue(Effect.succeed(new Map())),
        projectNamesByIds: vi.fn().mockReturnValue(Effect.succeed(new Map())),
        insertReport: vi.fn(),
        findReport: vi.fn(),
        listReports: vi.fn(),
        deleteReport: vi.fn(),
        insertReportConfig: vi.fn(),
        listReportConfigs: vi.fn(),
        updateReportConfig: vi.fn(),
        deleteReportConfig: vi.fn(),
    }
}

describe('AnalyticsService', () => {
    let repo: ReturnType<typeof makeRepository>
    let service: ReturnType<
        typeof provideTo<InstanceType<typeof AnalyticsService.live>>
    >

    beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(NOW)
        repo = makeRepository()
        service = provideTo(new AnalyticsService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(AnalyticsRepository, repo as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    describe('metrics that have no data source', () => {
        it.each(['applicationMetrics', 'databaseMetrics'] as const)(
            '%s is empty and says so, rather than reporting zeros',
            async (method) => {
                const call = service[method] as (
                    query: never
                ) => Effect.Effect<{
                    dataSource: string
                    data: unknown[]
                    timeRange: string
                }>
                const result = await run(
                    call({ timeRange: '1d', granularity: 'hour' } as never)
                )

                expect(result.dataSource).toBe('unavailable')
                expect(result.data).toEqual([])
                expect(result.timeRange).toBe('1d')
            }
        )
    })

    describe('deploymentMetrics', () => {
        const query = { timeRange: '1d', granularity: 'hour' } as never

        it('returns one bucket per hour of the window, all empty without deployments', async () => {
            const result = await run(service.deploymentMetrics(query))

            expect(result.dataSource).toBe('deployments')
            expect(result.data).toHaveLength(24)
            expect(
                result.data.every(
                    (bucket) =>
                        bucket.deploymentsCount === 0 &&
                        bucket.successRate === 0
                )
            ).toBe(true)
        })

        it('counts a deployment into its bucket and reports the window success rate', async () => {
            repo.deploymentsInRange.mockReturnValue(
                Effect.succeed([
                    deployment({ id: 'd-1', status: 'success' }),
                    deployment({
                        id: 'd-2',
                        status: 'failed',
                        deployCompletedAt: null,
                        errorMessage: 'build failed',
                    }),
                ])
            )

            const result = await run(service.deploymentMetrics(query))

            const populated = result.data.filter(
                (bucket) => bucket.deploymentsCount > 0
            )
            expect(populated).toHaveLength(1)
            expect(populated[0]).toMatchObject({
                deploymentsCount: 2,
                successRate: 50,
            })
        })

        it('averages the durations of the successful deployments in a bucket', async () => {
            repo.deploymentsInRange.mockReturnValue(
                Effect.succeed([
                    deployment({
                        id: 'd-1',
                        createdAt: minutesAgo(30),
                        deployCompletedAt: new Date(
                            minutesAgo(30).getTime() + 10_000
                        ),
                    }),
                    deployment({
                        id: 'd-2',
                        createdAt: minutesAgo(31),
                        deployCompletedAt: new Date(
                            minutesAgo(31).getTime() + 30_000
                        ),
                    }),
                ])
            )

            const result = await run(service.deploymentMetrics(query))

            const bucket = result.data.find((b) => b.deploymentsCount === 2)
            expect(bucket?.averageDeployTime).toBe(20_000)
        })

        it('ignores unfinished deployments when averaging', async () => {
            repo.deploymentsInRange.mockReturnValue(
                Effect.succeed([
                    deployment({
                        id: 'd-1',
                        createdAt: minutesAgo(30),
                        deployCompletedAt: new Date(
                            minutesAgo(30).getTime() + 10_000
                        ),
                    }),
                    deployment({
                        id: 'd-2',
                        createdAt: minutesAgo(31),
                        deployCompletedAt: null,
                    }),
                ])
            )

            const result = await run(service.deploymentMetrics(query))

            expect(
                result.data.find((b) => b.deploymentsCount === 2)
                    ?.averageDeployTime
            ).toBe(10_000)
        })

        it('lists the five most frequent failure reasons of a bucket, most frequent first', async () => {
            const failures = (reason: string, count: number) =>
                Array.from({ length: count }, (_, i) =>
                    deployment({
                        id: `${reason}-${String(i)}`,
                        status: 'failed',
                        deployCompletedAt: null,
                        errorMessage: reason,
                    })
                )
            repo.deploymentsInRange.mockReturnValue(
                Effect.succeed([
                    ...failures('oom', 3),
                    ...failures('timeout', 2),
                    ...failures('r3', 1),
                    ...failures('r4', 1),
                    ...failures('r5', 1),
                    ...failures('r6', 1),
                ])
            )

            const result = await run(service.deploymentMetrics(query))

            const reasons =
                result.data.find((b) => b.deploymentsCount > 0)
                    ?.failureReasons ?? []
            expect(reasons).toHaveLength(5)
            expect(reasons.slice(0, 2)).toEqual([
                { reason: 'oom', count: 3 },
                { reason: 'timeout', count: 2 },
            ])
        })

        it('counts rollbacks into their bucket', async () => {
            repo.rollbacksInRange.mockReturnValue(
                Effect.succeed([{ id: 'r-1', createdAt: minutesAgo(30) }])
            )

            const result = await run(service.deploymentMetrics(query))

            expect(
                result.data.reduce((sum, b) => sum + b.rollbackCount, 0)
            ).toBe(1)
        })

        it('restricts the deployments to the named services', async () => {
            repo.serviceRows.mockReturnValue(
                Effect.succeed([
                    { id: 's-1', name: 'web', projectId: 'p-1' },
                    { id: 's-2', name: 'worker', projectId: 'p-1' },
                ])
            )

            await run(
                service.deploymentMetrics({
                    ...(query as object),
                    services: ['web'],
                } as never)
            )

            expect(repo.deploymentsInRange).toHaveBeenCalledWith(
                expect.any(Date),
                expect.any(Date),
                ['s-1']
            )
        })

        it('reports nothing when the scope names no known service', async () => {
            repo.serviceRows.mockReturnValue(
                Effect.succeed([{ id: 's-1', name: 'web', projectId: 'p-1' }])
            )

            const result = await run(
                service.deploymentMetrics({
                    ...(query as object),
                    services: ['ghost'],
                } as never)
            )

            // Passing an empty id list would mean "every service", which would show the
            // whole platform under a filter that matched nothing.
            expect(repo.deploymentsInRange).not.toHaveBeenCalled()
            expect(result.data.every((b) => b.deploymentsCount === 0)).toBe(
                true
            )
        })

        it('names every run in the window, so the marker lane needs no second read', async () => {
            repo.serviceRows.mockReturnValue(
                Effect.succeed([{ id: 's-1', name: 'web', projectId: 'p-1' }])
            )
            repo.deploymentsInRange.mockReturnValue(
                Effect.succeed([
                    deployment({ id: 'd-1', status: 'success' }),
                    deployment({ id: 'd-2', status: 'failed' }),
                ])
            )

            const result = await run(service.deploymentMetrics(query))

            expect(result.runs).toEqual([
                expect.objectContaining({
                    id: 'd-1',
                    serviceName: 'web',
                    status: 'success',
                }),
                expect.objectContaining({ id: 'd-2', status: 'failed' }),
            ])
        })
    })

    describe('deploymentMetrics compare', () => {
        it('reads the preceding equal-length window and returns its totals', async () => {
            repo.deploymentsInRange
                // current window
                .mockReturnValueOnce(
                    Effect.succeed([
                        deployment({ id: 'd-1', status: 'success' }),
                        deployment({ id: 'd-2', status: 'failed' }),
                    ])
                )
                // preceding window
                .mockReturnValueOnce(
                    Effect.succeed([
                        deployment({ id: 'p-1', status: 'success' }),
                        deployment({ id: 'p-2', status: 'success' }),
                        deployment({ id: 'p-3', status: 'success' }),
                    ])
                )
            repo.rollbacksInRange
                .mockReturnValueOnce(Effect.succeed([]))
                .mockReturnValueOnce(
                    Effect.succeed([
                        {
                            deploymentId: 'p-1',
                            status: 'completed',
                            createdAt: minutesAgo(24 * 60 + 5),
                        },
                    ])
                )

            const result = await run(
                service.deploymentMetrics({
                    timeRange: '1d',
                    granularity: 'hour',
                    compare: 'previous',
                } as never)
            )

            expect(result.previous).toEqual({
                deploymentsCount: 3,
                rollbackCount: 1,
                successRate: 100,
            })
            const [current, previous] = repo.deploymentsInRange.mock.calls
            const currentStart = (current?.[0] as Date).getTime()
            const currentEnd = (current?.[1] as Date).getTime()
            expect((previous?.[1] as Date).getTime()).toBe(currentStart - 1)
            expect((previous?.[0] as Date).getTime()).toBe(
                currentStart - (currentEnd - currentStart)
            )
        })

        it('omits `previous` when no comparison was asked for', async () => {
            const result = await run(
                service.deploymentMetrics({
                    timeRange: '1d',
                    granularity: 'hour',
                    compare: 'none',
                } as never)
            )

            expect(result.previous).toBeUndefined()
            // One read per window, not two: asking for no comparison costs nothing.
            expect(repo.deploymentsInRange).toHaveBeenCalledTimes(1)
        })

        it('says "no prior data" with a null rate rather than a 0% collapse', async () => {
            const result = await run(
                service.deploymentMetrics({
                    timeRange: '1d',
                    granularity: 'hour',
                    compare: 'previous',
                } as never)
            )

            expect(result.previous).toEqual({
                deploymentsCount: 0,
                rollbackCount: 0,
                successRate: null,
            })
        })
    })

    describe('deploymentMetrics groupBy', () => {
        it('splits runs per service and attributes a rollback to its own service', async () => {
            repo.serviceRows.mockReturnValue(
                Effect.succeed([
                    { id: 's-1', name: 'web', projectId: 'p-1' },
                    { id: 's-2', name: 'worker', projectId: 'p-2' },
                ])
            )
            repo.deploymentsInRange.mockReturnValue(
                Effect.succeed([
                    deployment({ id: 'd-1', serviceId: 's-1' }),
                    deployment({ id: 'd-2', serviceId: 's-1' }),
                    deployment({ id: 'd-3', serviceId: 's-2' }),
                ])
            )
            repo.rollbacksInRange.mockReturnValue(
                Effect.succeed([
                    {
                        deploymentId: 'd-3',
                        status: 'completed',
                        createdAt: minutesAgo(20),
                    },
                ])
            )

            const result = await run(
                service.deploymentMetrics({
                    timeRange: '1d',
                    granularity: 'hour',
                    groupBy: 'service',
                } as never)
            )

            expect(result.breakdown).toEqual([
                { key: 'web', deploymentsCount: 2, rollbackCount: 0 },
                { key: 'worker', deploymentsCount: 1, rollbackCount: 1 },
            ])
        })

        it('splits per project, and keeps a rollback of an out-of-window run unattributed', async () => {
            repo.serviceRows.mockReturnValue(
                Effect.succeed([
                    { id: 's-1', name: 'web', projectId: 'p-1' },
                    { id: 's-2', name: 'worker', projectId: 'p-1' },
                ])
            )
            repo.projectNamesByIds.mockReturnValue(
                Effect.succeed(new Map([['p-1', 'Storefront']]))
            )
            repo.deploymentsInRange.mockReturnValue(
                Effect.succeed([
                    deployment({ id: 'd-1', serviceId: 's-1' }),
                    deployment({ id: 'd-2', serviceId: 's-2' }),
                ])
            )
            repo.rollbacksInRange.mockReturnValue(
                Effect.succeed([
                    {
                        deploymentId: 'old-1',
                        status: 'completed',
                        createdAt: minutesAgo(10),
                    },
                ])
            )

            const result = await run(
                service.deploymentMetrics({
                    timeRange: '1d',
                    granularity: 'hour',
                    groupBy: 'project',
                } as never)
            )

            expect(result.breakdown).toEqual([
                { key: 'Storefront', deploymentsCount: 2, rollbackCount: 0 },
                { key: 'unattributed', deploymentsCount: 0, rollbackCount: 1 },
            ])
        })

        it('returns no breakdown when the caller did not group', async () => {
            const result = await run(
                service.deploymentMetrics({
                    timeRange: '1d',
                    granularity: 'hour',
                    compare: 'none',
                } as never)
            )

            expect(result.breakdown).toBeUndefined()
        })
    })

    describe('serviceHealth', () => {
        it("derives each service's status from its latest deployment", async () => {
            repo.serviceRows.mockReturnValue(
                Effect.succeed([{ id: 's-1', name: 'web', projectId: 'p-1' }])
            )
            repo.latestDeploymentPerService.mockReturnValue(
                Effect.succeed(new Map([['s-1', deployment()]]))
            )

            const result = await run(service.serviceHealth())

            expect(result.dataSource).toBe('deployments')
            expect(result.data).toHaveLength(1)
            expect(result.data[0]).toMatchObject({
                serviceName: 'web',
                status: 'healthy',
            })
            expect(result.data[0]?.checks[0]).toMatchObject({
                name: 'latest-deployment',
                status: 'pass',
            })
        })

        it('reports a service that never deployed as unknown (a warning), not as failed', async () => {
            repo.serviceRows.mockReturnValue(
                Effect.succeed([{ id: 's-1', name: 'web', projectId: 'p-1' }])
            )

            const result = await run(service.serviceHealth())

            expect(result.data[0]).toMatchObject({ status: 'unknown' })
            expect(result.data[0]?.checks[0]).toMatchObject({
                status: 'warn',
                message: 'this service has no deployments yet',
            })
        })

        it('reports a failed latest deployment as failing', async () => {
            repo.serviceRows.mockReturnValue(
                Effect.succeed([{ id: 's-1', name: 'web', projectId: 'p-1' }])
            )
            repo.latestDeploymentPerService.mockReturnValue(
                Effect.succeed(
                    new Map([['s-1', deployment({ status: 'failed' })]])
                )
            )

            const result = await run(service.serviceHealth())

            expect(result.data[0]?.checks[0]?.status).toBe('fail')
        })

        it('names its source as deployments, with the latest check age and no uptime claim', async () => {
            repo.serviceRows.mockReturnValue(
                Effect.succeed([
                    { id: 's-1', name: 'web', projectId: 'p-1' },
                    { id: 's-2', name: 'fresh', projectId: 'p-1' },
                ])
            )
            repo.latestDeploymentPerService.mockReturnValue(
                Effect.succeed(
                    new Map([
                        ['s-1', deployment({ createdAt: minutesAgo(4) })],
                    ])
                )
            )

            const result = await run(service.serviceHealth())

            // Nothing writes `health_checks`, so the payload must not pretend a probe ran.
            expect(result.dataSource).toBe('deployments')
            expect(result.data.find((r) => r.serviceName === 'web')).toEqual(
                expect.objectContaining({
                    lastCheck: minutesAgo(4),
                    uptime: null,
                })
            )
            // Never deployed: `null`, because "no check" is not "0%".
            expect(
                result.data.find((r) => r.serviceName === 'fresh')
            ).toEqual(expect.objectContaining({ lastCheck: null, uptime: null }))
        })
    })

    describe('generateReport', () => {
        const input = {
            period: { start: new Date('2026-10-26T12:00:00.000Z'), end: NOW },
            format: 'json',
            includeResourceUsage: false,
            includeApplicationMetrics: true,
            includeDatabaseMetrics: false,
            includeDeploymentAnalytics: true,
            includeServiceHealth: false,
            includeUserActivity: false,
        } as const

        it('stores a completed report with the sections it included and the size of its content', async () => {
            repo.insertReport.mockImplementation((row: object) =>
                Effect.succeed({ id: 'report-1', ...row })
            )

            const report = await run(service.generateReport(input))

            expect(report).toMatchObject({
                id: 'report-1',
                status: 'completed',
                format: 'json',
            })
            const stored = repo.insertReport.mock.calls[0]?.[0] as {
                sections: string[]
                content: Record<string, unknown>
                sizeBytes: number
            }
            expect(stored.sections).toEqual([
                'deploymentAnalytics',
                'applicationMetrics',
            ])
            // A section with no data source is recorded as such, not omitted.
            expect(stored.content.applicationMetricsDataSource).toBe(
                'unavailable'
            )
            expect(stored.sizeBytes).toBe(
                Buffer.byteLength(JSON.stringify(stored.content), 'utf8')
            )
        })

        it('names the report after its period', async () => {
            repo.insertReport.mockImplementation((row: object) =>
                Effect.succeed({ id: 'report-1', ...row })
            )

            await run(service.generateReport(input))

            expect(repo.insertReport.mock.calls[0]?.[0]).toMatchObject({
                name: 'Analytics report — 2026-10-26 → 2026-10-27',
            })
        })

        it('queries the REQUESTED period, not the last N days from now', async () => {
            repo.insertReport.mockImplementation((row: object) =>
                Effect.succeed({ id: 'report-1', ...row })
            )
            const past = {
                start: new Date('2026-09-01T00:00:00.000Z'),
                end: new Date('2026-09-08T00:00:00.000Z'),
            }

            await run(
                service.generateReport({
                    ...input,
                    period: past,
                    includeApplicationMetrics: false,
                })
            )

            // The first range query is the deployment series for the report; anchoring it at
            // `now` would ask for 2026-10-26..27 and return somebody else's week.
            expect(repo.deploymentsInRange.mock.calls[0]?.slice(0, 2)).toEqual([
                past.start,
                past.end,
            ])
        })

        it('records a failed report, with the reason, when a section throws', async () => {
            repo.deploymentsInRange.mockReturnValue(
                Effect.fail(new Error('db down'))
            )
            repo.insertReport.mockImplementation((row: object) =>
                Effect.succeed({ id: 'report-2', ...row })
            )

            const report = await run(service.generateReport(input))

            expect(report).toMatchObject({
                status: 'failed',
                errorMessage: 'db down',
                sizeBytes: 0,
            })
        })
    })

    describe('reports', () => {
        const completed = {
            id: 'r-1',
            name: 'R',
            format: 'json',
            status: 'completed',
            content: { a: 1 },
            sizeBytes: 9,
        }

        it('findReport returns the stored report and answers not found otherwise', async () => {
            repo.findReport
                .mockReturnValueOnce(Effect.succeed(completed))
                .mockReturnValueOnce(Effect.succeed(null))

            await expect(run(service.findReport('r-1'))).resolves.toBe(
                completed
            )
            await expect(
                run(service.findReport('ghost'))
            ).rejects.toBeInstanceOf(AnalyticsReportNotFound)
        })

        it('deleteReport confirms a deletion and answers not found for an unknown report', async () => {
            repo.deleteReport
                .mockReturnValueOnce(Effect.succeed(true))
                .mockReturnValueOnce(Effect.succeed(false))

            await expect(run(service.deleteReport('r-1'))).resolves.toEqual({
                success: true,
            })
            await expect(
                run(service.deleteReport('ghost'))
            ).rejects.toBeInstanceOf(AnalyticsReportNotFound)
        })

        it('downloadReport hands back the content of a completed report', async () => {
            repo.findReport.mockReturnValue(Effect.succeed(completed))

            await expect(run(service.downloadReport('r-1'))).resolves.toEqual({
                name: 'R',
                format: 'json',
                content: { a: 1 },
                sizeBytes: 9,
            })
        })

        it('downloadReport refuses a report that did not complete, naming its status', async () => {
            repo.findReport.mockReturnValue(
                Effect.succeed({ ...completed, status: 'failed' })
            )

            await expect(
                run(service.downloadReport('r-1'))
            ).rejects.toMatchObject({ kind: 'not_found', status: 'failed' })
        })
    })

    describe('report configurations', () => {
        it('stores a config with defaults for the optional fields', async () => {
            repo.insertReportConfig.mockImplementation((row: object) =>
                Effect.succeed({ id: 'cfg-1', ...row })
            )

            await run(
                service.createReportConfig({
                    name: 'Daily',
                    metrics: ['deployments'],
                    schedule: 'daily',
                })
            )

            expect(repo.insertReportConfig).toHaveBeenCalledWith({
                name: 'Daily',
                description: null,
                metrics: ['deployments'],
                schedule: 'daily',
                recipients: [],
            })
        })

        it('updates only the fields it was given', async () => {
            repo.updateReportConfig.mockReturnValue(
                Effect.succeed({ id: 'cfg-1' })
            )

            await run(
                service.updateReportConfig('cfg-1', {
                    name: 'Weekly',
                    schedule: 'weekly',
                })
            )

            expect(repo.updateReportConfig).toHaveBeenCalledWith('cfg-1', {
                name: 'Weekly',
                schedule: 'weekly',
            })
        })

        it('answers not found when updating or deleting an unknown config', async () => {
            repo.updateReportConfig.mockReturnValue(Effect.succeed(null))
            repo.deleteReportConfig.mockReturnValue(Effect.succeed(false))

            await expect(
                run(service.updateReportConfig('ghost', { name: 'x' }))
            ).rejects.toBeInstanceOf(AnalyticsReportNotFound)
            await expect(
                run(service.deleteReportConfig('ghost'))
            ).rejects.toBeInstanceOf(AnalyticsReportNotFound)
        })
    })
})
