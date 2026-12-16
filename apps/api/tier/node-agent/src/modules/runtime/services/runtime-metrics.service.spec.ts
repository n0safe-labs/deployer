import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    RuntimeDomainPreconditionError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeDomainGatewayShape,
} from './runtime-domain-gateway.service'
import {
    RuntimeMetricsInvalidArgumentError,
    RuntimeMetricsService,
} from './runtime-metrics.service'

const workload: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['metrics.read'],
    expiresAt: 4_102_444_800_000,
}

const call: RuntimeDomainCall = {
    workload,
    requestId: 'req-1',
    traceparent: null,
}

const NOW = '2026-01-01T00:00:00.000Z'

const catalog = {
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    metrics: [],
    generatedAt: NOW,
}

const series = {
    metric: 'container.cpu',
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    from: NOW,
    to: '2026-01-01T01:00:00.000Z',
    stepSeconds: 60,
    aggregation: 'avg' as const,
    source: 'none' as const,
    coverage: 'none' as const,
    sampleCount: 0,
    points: [],
    retentionFrom: null,
    generatedAt: NOW,
}

const scrape = {
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    configured: true as const,
    descriptor: {
        enabled: true,
        path: '/metrics',
        port: 9464,
        scheme: 'http' as const,
        intervalSeconds: 15,
        labels: {},
    },
    source: 'service' as const,
    generatedAt: NOW,
}

const fakeNodeState = {
    state: () => Effect.succeed({ config: null }),
} as never

async function runMetrics<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: Partial<RuntimeDomainGatewayShape>
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                RuntimeDomainGateway,
                gateway as RuntimeDomainGatewayShape
            ),
            Effect.provideService(NodeState, fakeNodeState)
        )
    )
}

async function failMetrics<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: Partial<RuntimeDomainGatewayShape>
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(
                RuntimeDomainGateway,
                gateway as RuntimeDomainGatewayShape
            ),
            Effect.provideService(NodeState, fakeNodeState)
        ) as Effect.Effect<E>
    )
}

const service = new RuntimeMetricsService.live()

const gateway: Partial<RuntimeDomainGatewayShape> = {
    getMetricsCatalog: () => Effect.succeed(catalog),
    getMetricsSeries: () => Effect.succeed(series),
    getMetricsScrape: () => Effect.succeed(scrape),
}

describe('RuntimeMetricsService', () => {
    it('delegates catalog, series and scrape and parses their responses', async () => {
        const getMetricsSeries = vi.fn(() => Effect.succeed(series))
        await expect(
            runMetrics(service.catalog(call), gateway)
        ).resolves.toEqual(catalog)
        await expect(
            runMetrics(
                service.series(call, {
                    metric: ' container.cpu ',
                    range: '6h',
                    stepSeconds: 30,
                    from: '2026-01-01T00:00:00.000Z',
                    to: new Date('2026-01-01T01:00:00.000Z'),
                    labels: '{"container":"web"}',
                }),
                { ...gateway, getMetricsSeries }
            )
        ).resolves.toEqual(series)
        expect(getMetricsSeries).toHaveBeenCalledWith(call, {
            metric: 'container.cpu',
            range: '6h',
            stepSeconds: 30,
            from: new Date('2026-01-01T00:00:00.000Z'),
            to: new Date('2026-01-01T01:00:00.000Z'),
            labels: '{"container":"web"}',
        })
        await expect(
            runMetrics(service.scrape(call), gateway)
        ).resolves.toEqual(scrape)
    })

    it('defaults the series range to 1h', async () => {
        const getMetricsSeries = vi.fn(() => Effect.succeed(series))
        await runMetrics(service.series(call, { metric: 'container.cpu' }), {
            ...gateway,
            getMetricsSeries,
        })
        expect(getMetricsSeries).toHaveBeenCalledWith(call, {
            metric: 'container.cpu',
            range: '1h',
        })
    })

    it('rejects malformed labels and ranges with typed 400 errors', async () => {
        const getMetricsSeries = vi.fn(() => Effect.succeed(series))
        for (const query of [
            { metric: 'cpu', labels: 'not-json' },
            { metric: 'cpu', labels: '[]' },
            { metric: 'cpu', labels: '{"a":1}' },
            {
                metric: 'cpu',
                range: '2h' as never,
            },
            { metric: 'cpu', range: '1h' as const, stepSeconds: 5 },
            {
                metric: 'cpu',
                from: '2026-01-02T00:00:00.000Z',
                to: '2026-01-01T00:00:00.000Z',
            },
        ]) {
            const error = await failMetrics(service.series(call, query), {
                ...gateway,
                getMetricsSeries,
            })
            expect(error).toBeInstanceOf(RuntimeMetricsInvalidArgumentError)
        }
        expect(getMetricsSeries).not.toHaveBeenCalled()
    })

    it('propagates precondition and maps invalid responses to unavailable', async () => {
        const precondition = await failMetrics(service.scrape(call), {
            getMetricsScrape: () =>
                Effect.fail(
                    new RuntimeDomainPreconditionError(
                        'runtime',
                        'scrape_unconfigured'
                    )
                ),
        })
        expect(precondition).toBeInstanceOf(RuntimeDomainPreconditionError)
        expect((precondition as RuntimeDomainPreconditionError).reason).toBe(
            'scrape_unconfigured'
        )

        const effects: Effect.Effect<
            unknown,
            RuntimeMetricsInvalidArgumentError | RuntimeDomainError,
            RuntimeDomainGateway | NodeState
        >[] = [
            service.catalog(call),
            service.series(call, { metric: 'cpu' }),
            service.scrape(call),
        ]
        for (const effect of effects) {
            const error = await failMetrics(effect, {
                getMetricsCatalog: () =>
                    Effect.succeed({ metrics: 'bad' } as never),
                getMetricsSeries: () =>
                    Effect.succeed({ metric: 'cpu' } as never),
                getMetricsScrape: () =>
                    Effect.succeed({ configured: true } as never),
            })
            expect(error).toBeInstanceOf(RuntimeDomainUnavailableError)
        }
    })
})
