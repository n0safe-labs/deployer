import { Effect, Exit } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { ServiceObservabilityClientsPort } from '../service-observability.clients.port'

import { ServiceObservabilityService } from './service-observability.service'

const SERVICE_ID = 'ea51d504-a0c0-46a7-a855-3a96ce52b854'
const FROM = new Date('2026-12-15T11:00:00.000Z')
const TO = new Date('2026-12-15T12:00:00.000Z')

// eslint-disable-next-line turbo/no-undeclared-env-vars -- test env override, not a build input
const previousEnv = process.env.OBSERVABILITY_TRACE_QUERY_URL

afterEach(() => {
    if (previousEnv === undefined)
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test env override, not a build input
        delete process.env.OBSERVABILITY_TRACE_QUERY_URL
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- test env override, not a build input
    else process.env.OBSERVABILITY_TRACE_QUERY_URL = previousEnv
})

function provide(
    effect: Effect.Effect<unknown, unknown, unknown>,
    deps: {
        readonly findService?: () => Effect.Effect<unknown, unknown>
        readonly history?: (input: unknown) => Effect.Effect<unknown, unknown>
    } = {}
) {
    const history =
        deps.history ??
        (() =>
            Effect.succeed({
                organizationId: 'org-1',
                serviceId: SERVICE_ID,
                projectId: null,
                environment: null,
                metric: null,
                source: 'rollup',
                status: 'no_data',
                buckets: [],
                from: FROM.toISOString(),
                to: TO.toISOString(),
                stepSeconds: 300,
                retentionFrom: null,
                generatedAt: TO.toISOString(),
            }))
    return Effect.runPromiseExit(
        (effect as Effect.Effect<unknown, unknown>).pipe(
            Effect.provideService(ScreenReadService, {
                findService:
                    deps.findService ??
                    (() => Effect.succeed({ id: SERVICE_ID, name: 'api' })),
            } as never),
            Effect.provideService(ServiceObservabilityClientsPort, {
                effectFor: () => ({ history }),
            } as never)
        )
    )
}

describe('G09 service-observability trace query', () => {
    it('returns typed unconfigured state without fabricating spans when trace env is absent', async () => {
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test env override, not a build input
        delete process.env.OBSERVABILITY_TRACE_QUERY_URL
        const exit = await provide(
            new ServiceObservabilityService.live().traceQuery({
                serviceId: SERVICE_ID,
                limit: 50,
            })
        )
        expect(Exit.isSuccess(exit)).toBe(true)
        if (Exit.isSuccess(exit)) {
            expect(exit.value).toMatchObject({
                status: 'unconfigured',
                dependency: 'OBSERVABILITY_TRACE_QUERY_URL',
            })
            expect(exit.value).not.toHaveProperty('traces')
        }
    })

    it('refuses a service outside the caller tenancy gate before any trace query', async () => {
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- test env override, not a build input
        delete process.env.OBSERVABILITY_TRACE_QUERY_URL
        const exit = await provide(
            new ServiceObservabilityService.live().traceQuery({
                serviceId: SERVICE_ID,
                limit: 50,
            }),
            {
                findService: () =>
                    Effect.fail(new Error('project access denied')),
            }
        )
        expect(Exit.isFailure(exit)).toBe(true)
    })
})

describe('G09 service-observability metric history read', () => {
    it('passes tenant + service scope to the runtime contract and maps no_data honestly', async () => {
        const history = vi.fn((_input: unknown) =>
            Effect.succeed({
                organizationId: 'tenant',
                serviceId: SERVICE_ID,
                projectId: null,
                environment: null,
                metric: 'cpu.percent',
                source: 'none',
                status: 'no_data',
                buckets: [],
                from: FROM.toISOString(),
                to: TO.toISOString(),
                stepSeconds: 300,
                retentionFrom: '2026-11-15T12:00:00.000Z',
                generatedAt: TO.toISOString(),
            })
        )
        const exit = await provide(
            new ServiceObservabilityService.live().metricsHistory({
                serviceId: SERVICE_ID,
                from: FROM,
                to: TO,
                metric: 'cpu.percent',
                stepSeconds: 300,
            }),
            { history }
        )
        expect(Exit.isSuccess(exit)).toBe(true)
        expect(history).toHaveBeenCalledTimes(1)
        const called = history.mock.calls[0]?.[0] as {
            readonly query: {
                readonly organizationId: string
                readonly serviceId: string
            }
        }
        expect(called.query.serviceId).toBe(SERVICE_ID)
        expect(called.query.organizationId.length).toBeGreaterThan(0)
        if (Exit.isSuccess(exit)) {
            expect(exit.value).toMatchObject({
                status: 'no_data',
                source: 'none',
                buckets: [],
                metric: 'cpu.percent',
            })
        }
    })

    it('reports a failed runtime read as typed not_checked with empty buckets (never zero)', async () => {
        const exit = await provide(
            new ServiceObservabilityService.live().metricsHistory({
                serviceId: SERVICE_ID,
                from: FROM,
                to: TO,
                stepSeconds: 300,
            }),
            {
                history: () => Effect.fail(new Error('runtime unavailable')),
            }
        )
        expect(Exit.isSuccess(exit)).toBe(true)
        if (Exit.isSuccess(exit)) {
            expect(exit.value).toMatchObject({
                status: 'not_checked',
                source: 'none',
                buckets: [],
                notChecked: ['metrics_history'],
            })
        }
    })

    it('fails the tenancy gate for a cross-organization service', async () => {
        const history = vi.fn()
        const exit = await provide(
            new ServiceObservabilityService.live().metricsHistory({
                serviceId: SERVICE_ID,
                from: FROM,
                to: TO,
                stepSeconds: 300,
            }),
            {
                findService: () =>
                    Effect.fail(new Error('cross-organization denied')),
                history,
            }
        )
        expect(Exit.isFailure(exit)).toBe(true)
        expect(history).not.toHaveBeenCalled()
    })
})
