import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'

import { HealthInternalService } from './health-internal.service'

type Row = Record<string, unknown>

/**
 * A narrow stand-in for the Drizzle handle.
 *
 * Every chained method returns the same builder; the methods that END a chain
 * (`limit`, `groupBy`) take the next pre-seeded result. A builder is also an
 * Effect, so a chain that ends on `orderBy` resolves when yielded. That is
 * enough for the four read shapes this service builds and keeps the spec off a
 * real database.
 */
function builderFrom(next: () => unknown) {
    const builder = Object.assign(Effect.suspend(() => Effect.succeed(next())), {
        from: () => builder,
        where: () => builder,
        leftJoin: () => builder,
        orderBy: () => builder,
        limit: () => Effect.succeed(next()),
        groupBy: () => Effect.succeed(next()),
    })
    return builder
}

function databaseWith(
    results: readonly unknown[],
    executeRows: readonly Row[] = []
) {
    let index = 0
    let executeIndex = 0
    const next = () => results[index++]
    return {
        select: () => builderFrom(next),
        selectDistinctOn: () => builderFrom(next),
        execute: () => {
            const rows = executeRows[executeIndex++] ?? []
            return Effect.succeed(rows)
        },
    }
}

function run<A, E>(
    effect: Effect.Effect<A, E, DatabasePort>,
    db: unknown
): Promise<A> {
    return Effect.runPromise(
        Effect.provideService(effect, DatabasePort, { db } as never)
    )
}

const CHECKED_AT = new Date('2026-12-14T10:00:00.000Z')
const FAILED_AT = new Date('2026-12-13T10:00:00.000Z')
const RECOVERED_AT = new Date('2026-12-13T11:00:00.000Z')

const probe = {
    checkedAt: CHECKED_AT,
    status: 'healthy',
    message: 'ok',
    details: null,
    responseTime: 5,
    environmentId: null,
}

describe('HealthInternalService', () => {
    const peer = new PeerReads(
        {
            bindEffectWithHeaders: () =>
                ({
                    environmentRefs: ({
                        ids,
                    }: {
                        readonly ids: readonly string[]
                    }) =>
                        Effect.succeed({
                            environments: ids.map((id) => ({
                                id,
                                name: id === 'env-1' ? 'production' : 'staging',
                            })),
                        }),
                    serviceCatalog: ({
                        ids,
                    }: {
                        readonly ids: readonly string[]
                    }) =>
                        Effect.succeed({
                            services: ids.map((id) => ({
                                id,
                                name: 'api',
                                projectId: 'project-1',
                            })),
                        }),
                }) as never,
        } as never,
        {
            get: () => Effect.succeed('platform-secret-gen-1'),
            accepted: () => Effect.succeed(['platform-secret-gen-1']),
        },
        'svc-health'
    )
    const service = new HealthInternalService.live(peer)

    it('answers an empty service list without opening a query', async () => {
        const explode = {
            select: () => {
                throw new Error('a query ran for an empty service list')
            },
            selectDistinctOn: () => {
                throw new Error('a query ran for an empty service list')
            },
        }

        await expect(run(service.latest([]), explode)).resolves.toEqual({
            rows: [],
        })
        await expect(
            run(service.analytics([], new Date()), explode)
        ).resolves.toEqual({ latest: [], stats: [] })
    })

    it('maps the history read and turns string aggregates into numbers', async () => {
        const db = databaseWith([
            [probe],
            [{ status: 'healthy', count: '3' }],
            [],
            [{ status: 'unhealthy', count: '2' }],
            [probe],
            [
                {
                    alertOnFailure: true,
                    alertWebhookUrl: 'https://hooks.example/health',
                    alertEmail: null,
                },
            ],
            [{ checkedAt: FAILED_AT }],
            [
                {
                    environmentId: 'env-1',
                    environmentName: 'production',
                    status: 'healthy',
                    day: '7',
                    week: '9',
                    month: '10',
                },
                {
                    environmentId: null,
                    environmentName: null,
                    status: 'healthy',
                    day: '1',
                    week: '1',
                    month: '1',
                },
            ],
            [
                {
                    environmentId: 'env-2',
                    environmentName: 'staging',
                    checkedAt: CHECKED_AT,
                    status: 'unhealthy',
                    message: 'boom',
                    details: {},
                    responseTime: null,
                },
                {
                    environmentId: null,
                    environmentName: null,
                    checkedAt: CHECKED_AT,
                    status: 'healthy',
                    message: 'ok',
                    details: null,
                    responseTime: 1,
                },
            ],
            [{ checkedAt: RECOVERED_AT }],
        ])

        const result = await run(service.history('svc-1'), db)

        expect(result.history).toHaveLength(1)
        expect(result.day).toEqual([{ status: 'healthy', count: 3 }])
        expect(result.month).toEqual([{ status: 'unhealthy', count: 2 }])
        expect(result.latest?.message).toBe('ok')
        expect(result.config?.alertWebhookUrl).toBe(
            'https://hooks.example/health'
        )
        expect(result.lastFailureAt).toEqual(FAILED_AT)
        expect(result.lastRecoveryAt).toEqual(RECOVERED_AT)
        // The null environment row is not an environment.
        expect(result.environments).toEqual([
            {
                environmentId: 'env-1',
                environmentName: 'production',
                status: 'healthy',
                day: 7,
                week: 9,
                month: 10,
            },
        ])
        expect(result.environmentLatest).toEqual([
            {
                environmentId: 'env-2',
                environmentName: 'staging',
                checkedAt: CHECKED_AT,
                status: 'unhealthy',
                message: 'boom',
                details: {},
                responseTime: null,
            },
        ])
    })

    it('maps the SLO scan numerics and keeps a missing percentile null', async () => {
        const execute = vi.fn(() =>
            Effect.succeed([
                {
                    service_id: 'svc-1',
                    service_name: 'api',
                    project_id: 'project-1',
                    one_hour_samples: '10',
                    one_hour_good: '9',
                    one_hour_latency_good: '8',
                    one_hour_p95: '120.5',
                    six_hours_samples: '20',
                    six_hours_good: '18',
                    six_hours_latency_good: '17',
                    six_hours_p95: null,
                    day_samples: '30',
                    day_good: '29',
                    day_latency_good: '28',
                    day_p95: '99',
                    month_samples: '40',
                    month_good: '39',
                    month_latency_good: '38',
                    month_p95: '150',
                },
            ])
        )

        const result = await run(service.slo(CHECKED_AT), {
            execute,
            select: () => {
                throw new Error('slo must use one raw scan')
            },
        })

        expect(execute).toHaveBeenCalledOnce()
        expect(result.rows).toEqual([
            {
                serviceId: 'svc-1',
                projectId: 'project-1',
                serviceName: 'api',
                windows: {
                    oneHour: {
                        samples: 10,
                        good: 9,
                        latencyGood: 8,
                        p95Ms: 120.5,
                    },
                    sixHours: {
                        samples: 20,
                        good: 18,
                        latencyGood: 17,
                        p95Ms: null,
                    },
                    day: {
                        samples: 30,
                        good: 29,
                        latencyGood: 28,
                        p95Ms: 99,
                    },
                    month: {
                        samples: 40,
                        good: 39,
                        latencyGood: 38,
                        p95Ms: 150,
                    },
                },
            },
        ])
    })
})
