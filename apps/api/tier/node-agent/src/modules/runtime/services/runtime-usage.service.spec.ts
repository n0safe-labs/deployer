import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { RUNTIME_USAGE_QUOTA_DEFAULTS } from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainGatewayShape,
    type RuntimeUsageRead,
} from './runtime-domain-gateway.service'
import {
    RuntimeUsageMeter,
    type RuntimeUsageMeterShape,
} from './runtime-usage-meter.service'
import {
    RuntimeUsageInvalidArgumentError,
    RuntimeUsageService,
    RuntimeUsageStoreUnavailableError,
} from './runtime-usage.service'

const NOW_MS = Date.parse('2026-01-01T12:00:30.000Z')
const NOW_ISO = new Date(NOW_MS).toISOString()

const workload: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['usage.read'],
    expiresAt: 4_102_444_800_000,
}

const call: RuntimeDomainCall = {
    workload,
    requestId: 'req-1',
    traceparent: null,
}

const nodeState = {
    state: () => Effect.succeed({ config: null }),
} as never

const readWith = (
    overrides: Partial<RuntimeUsageRead> = {}
): RuntimeUsageRead => ({
    range: '24h',
    bucketSeconds: 60,
    series: [],
    totals: null,
    sampleCount: 0,
    generatedAt: NOW_ISO,
    ...overrides,
})

type Deps = RuntimeDomainGateway | RuntimeUsageMeter | NodeState

async function runUsage<A, E>(
    effect: Effect.Effect<A, E, Deps>,
    options: {
        readonly gateway?: Partial<RuntimeDomainGatewayShape>
        readonly meter?: Partial<RuntimeUsageMeterShape>
    } = {}
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                RuntimeDomainGateway,
                (options.gateway ?? {}) as RuntimeDomainGatewayShape
            ),
            Effect.provideService(
                RuntimeUsageMeter,
                (options.meter ?? {
                    flush: () => Effect.void,
                }) as RuntimeUsageMeterShape
            ),
            Effect.provideService(NodeState, nodeState)
        )
    )
}

async function failUsage<A, E>(
    effect: Effect.Effect<A, E, Deps>,
    options: {
        readonly gateway?: Partial<RuntimeDomainGatewayShape>
        readonly meter?: Partial<RuntimeUsageMeterShape>
    } = {}
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(
                RuntimeDomainGateway,
                (options.gateway ?? {}) as RuntimeDomainGatewayShape
            ),
            Effect.provideService(
                RuntimeUsageMeter,
                (options.meter ?? {
                    flush: () => Effect.void,
                }) as RuntimeUsageMeterShape
            ),
            Effect.provideService(NodeState, nodeState)
        ) as Effect.Effect<E>
    )
}

const service = new RuntimeUsageService.live({
    now: () => new Date(NOW_MS),
})

describe('RuntimeUsageService', () => {
    it('computes quota used/remaining from buckets within the quota windows', async () => {
        const read = readWith({
            series: [
                {
                    bucketStart: '2026-01-01T12:00:00.000Z',
                    requests: 3,
                    mutations: 1,
                    streamOpens: 0,
                    rateLimitRefusals: 0,
                    bytesIn: 10,
                    bytesOut: 20,
                    sampleCount: 1,
                },
                {
                    bucketStart: '2026-01-01T11:30:00.000Z',
                    requests: 10,
                    mutations: 5,
                    streamOpens: 1,
                    rateLimitRefusals: 0,
                    bytesIn: 0,
                    bytesOut: 0,
                    sampleCount: 1,
                },
            ],
            totals: {
                requests: 13,
                mutations: 6,
                streamOpens: 1,
                rateLimitRefusals: 0,
                bytesIn: 10,
                bytesOut: 20,
                sampleCount: 2,
            },
            sampleCount: 2,
        })
        const flush = vi.fn(() => Effect.void)
        const getUsage = vi.fn(() => Effect.succeed(read))
        const result = await runUsage(service.get(call, { range: '24h' }), {
            gateway: { getUsage },
            meter: { flush },
        })
        expect(flush).toHaveBeenCalledTimes(1)
        expect(getUsage).toHaveBeenCalledWith(call, { range: '24h' })
        expect(result.quota).toEqual({
            ...RUNTIME_USAGE_QUOTA_DEFAULTS,
            used: { requests: 3, mutations: 1 },
            remaining: { requests: 117, mutations: 29 },
        })
        expect(result.sampleCount).toBe(2)
    })

    it('does not fabricate zero usage when no samples exist', async () => {
        const read = readWith()
        const result = await runUsage(service.get(call, {}), {
            gateway: { getUsage: () => Effect.succeed(read) },
        })
        expect(result.quota.used).toEqual({
            requests: null,
            mutations: null,
        })
        expect(result.quota.remaining).toEqual({
            requests: null,
            mutations: null,
        })
    })

    it('clamps remaining at zero when usage exceeds the default budget', async () => {
        const read = readWith({
            series: [
                {
                    bucketStart: '2026-01-01T12:00:00.000Z',
                    requests: 200,
                    mutations: 40,
                    streamOpens: 0,
                    rateLimitRefusals: 0,
                    bytesIn: 0,
                    bytesOut: 0,
                    sampleCount: 1,
                },
            ],
            sampleCount: 1,
        })
        const result = await runUsage(service.get(call, {}), {
            gateway: { getUsage: () => Effect.succeed(read) },
        })
        expect(result.quota.remaining).toEqual({
            requests: 0,
            mutations: 0,
        })
    })

    it('rejects invalid ranges and maps flush failures to usage_store_unavailable', async () => {
        const getUsage = vi.fn(() => Effect.succeed(readWith()))
        const invalid = await failUsage(service.get(call, { range: '2h' }), {
            gateway: { getUsage },
        })
        expect(invalid).toBeInstanceOf(RuntimeUsageInvalidArgumentError)
        expect((invalid as RuntimeUsageInvalidArgumentError).reason).toBe(
            'invalid_range'
        )

        const store = await failUsage(service.get(call, {}), {
            gateway: { getUsage },
            meter: {
                flush: () =>
                    Effect.fail(
                        new RuntimeDomainUnavailableError(
                            'runtime',
                            'usage_store_unavailable'
                        )
                    ),
            },
        })
        expect(store).toBeInstanceOf(RuntimeUsageStoreUnavailableError)
        expect(getUsage).not.toHaveBeenCalled()
    })

    it('propagates domain errors and maps invalid responses to unavailable', async () => {
        const unavailable = await failUsage(service.get(call, {}), {
            gateway: {
                getUsage: () =>
                    Effect.fail(
                        new RuntimeDomainUnavailableError(
                            'runtime',
                            'domain_unavailable'
                        )
                    ),
            },
        })
        expect(unavailable).toBeInstanceOf(RuntimeDomainUnavailableError)

        const invalid = await failUsage(service.get(call, {}), {
            gateway: {
                getUsage: () =>
                    Effect.succeed({
                        range: '24h',
                    } as unknown as RuntimeUsageRead),
            },
        })
        expect(invalid).toBeInstanceOf(RuntimeDomainUnavailableError)
        expect((invalid as RuntimeDomainUnavailableError).reason).toBe(
            'invalid_response'
        )
    })
})
