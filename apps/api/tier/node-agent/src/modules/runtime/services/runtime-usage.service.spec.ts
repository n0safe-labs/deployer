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
import { RuntimeGovernanceUnavailableError } from './runtime-governance-gateway.service'
import {
    RuntimeQuotaPolicyService,
    type RuntimeQuotaPolicyResolution,
    type RuntimeQuotaPolicyServiceShape,
} from './runtime-quota-policy.service'
import { RUNTIME_QUOTA_DEFAULTS } from './runtime-quota.service'
import {
    RuntimeUsageMeter,
    type RuntimeUsageMeterShape,
} from './runtime-usage-meter.service'
import {
    RuntimeUsageInvalidArgumentError,
    RuntimeUsageQuotaPolicyUnavailableError,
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

const defaultResolution = (
    overrides: Partial<RuntimeQuotaPolicyResolution> = {}
): RuntimeQuotaPolicyResolution => ({
    config: RUNTIME_QUOTA_DEFAULTS,
    source: 'default',
    policyId: null,
    scopeKind: null,
    scopeRef: null,
    revision: null,
    fetchedAt: NOW_MS,
    workloadKey: JSON.stringify([workload.workloadId, workload.deploymentId]),
    ...overrides,
})

function fakeQuotaPolicy(
    overrides: Partial<RuntimeQuotaPolicyServiceShape> = {}
): RuntimeQuotaPolicyServiceShape {
    return {
        failureMode: 'fail_closed',
        syncEnabled: true,
        sync: () => Effect.succeed(defaultResolution()),
        syncIfNeeded: () => Effect.succeed(defaultResolution()),
        resolveConfig: () => Effect.succeed(defaultResolution().config),
        cached: () => null,
        invalidate: () => undefined,
        ...overrides,
    }
}

type Deps =
    | RuntimeDomainGateway
    | RuntimeUsageMeter
    | NodeState
    | RuntimeQuotaPolicyService

async function runUsage<A, E>(
    effect: Effect.Effect<A, E, Deps>,
    options: {
        readonly gateway?: Partial<RuntimeDomainGatewayShape>
        readonly meter?: Partial<RuntimeUsageMeterShape>
        readonly quotaPolicy?: Partial<RuntimeQuotaPolicyServiceShape>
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
            Effect.provideService(NodeState, nodeState),
            Effect.provideService(
                RuntimeQuotaPolicyService,
                fakeQuotaPolicy(options.quotaPolicy)
            )
        )
    )
}

async function failUsage<A, E>(
    effect: Effect.Effect<A, E, Deps>,
    options: {
        readonly gateway?: Partial<RuntimeDomainGatewayShape>
        readonly meter?: Partial<RuntimeUsageMeterShape>
        readonly quotaPolicy?: Partial<RuntimeQuotaPolicyServiceShape>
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
            Effect.provideService(NodeState, nodeState),
            Effect.provideService(
                RuntimeQuotaPolicyService,
                fakeQuotaPolicy(options.quotaPolicy)
            )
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

    it('resolves effective persisted quota limits and metadata as runtime_policy', async () => {
        const config = {
            requestWindowMs: 120_000,
            requestMax: 10,
            mutationWindowMs: 120_000,
            mutationMax: 4,
            maxConcurrency: 3,
            maxStreams: 1,
            leaseRetryAfterMs: 500,
        }
        const policyResolution = defaultResolution({
            config,
            source: 'policy',
            policyId: 'policy-1',
            scopeKind: 'workload',
            scopeRef: 'api:production',
            revision: 7,
            fetchedAt: Date.parse('2025-12-31T00:00:00.000Z'),
        })
        const syncIfNeeded = vi.fn(() => Effect.succeed(policyResolution))
        const read = readWith({
            series: [
                {
                    bucketStart: '2026-01-01T11:59:20.000Z',
                    requests: 6,
                    mutations: 3,
                    streamOpens: 0,
                    rateLimitRefusals: 0,
                    bytesIn: 0,
                    bytesOut: 0,
                    sampleCount: 1,
                },
            ],
            totals: {
                requests: 6,
                mutations: 3,
                streamOpens: 0,
                rateLimitRefusals: 0,
                bytesIn: 0,
                bytesOut: 0,
                sampleCount: 1,
            },
            sampleCount: 1,
        })
        const result = await runUsage(service.get(call, {}), {
            gateway: { getUsage: () => Effect.succeed(read) },
            quotaPolicy: { syncIfNeeded },
        })
        expect(syncIfNeeded).toHaveBeenCalledWith(call)
        expect(result.quota).toEqual({
            source: 'runtime_policy',
            requestWindowMs: 120_000,
            requestMax: 10,
            mutationWindowMs: 120_000,
            mutationMax: 4,
            maxConcurrency: 3,
            maxStreams: 1,
            policyId: 'policy-1',
            scopeKind: 'workload',
            scopeRef: 'api:production',
            revision: 7,
            fetchedAt: '2025-12-31T00:00:00.000Z',
            used: { requests: 6, mutations: 3 },
            remaining: { requests: 4, mutations: 1 },
        })
    })

    it('reports runtime_defaults when no policy exists or remote sync is disabled', async () => {
        const read = readWith()
        const noPolicy = await runUsage(service.get(call, {}), {
            gateway: { getUsage: () => Effect.succeed(read) },
            quotaPolicy: {
                syncIfNeeded: () => Effect.succeed(defaultResolution()),
            },
        })
        expect(noPolicy.quota).toEqual({
            ...RUNTIME_USAGE_QUOTA_DEFAULTS,
            used: { requests: null, mutations: null },
            remaining: { requests: null, mutations: null },
        })

        const syncIfNeeded = vi.fn(() => Effect.succeed(defaultResolution()))
        const disabled = await runUsage(service.get(call, {}), {
            gateway: { getUsage: () => Effect.succeed(read) },
            quotaPolicy: { syncEnabled: false, syncIfNeeded },
        })
        expect(syncIfNeeded).not.toHaveBeenCalled()
        expect(disabled.quota).toEqual({
            ...RUNTIME_USAGE_QUOTA_DEFAULTS,
            used: { requests: null, mutations: null },
            remaining: { requests: null, mutations: null },
        })
    })

    it('fails typed when policy lookup fails or resolves a fallback_default', async () => {
        const read = readWith()
        const failedLookup = await failUsage(service.get(call, {}), {
            gateway: { getUsage: () => Effect.succeed(read) },
            quotaPolicy: {
                syncIfNeeded: () =>
                    Effect.fail(
                        new RuntimeGovernanceUnavailableError('network')
                    ),
            },
        })
        expect(failedLookup).toBeInstanceOf(
            RuntimeUsageQuotaPolicyUnavailableError
        )
        expect(failedLookup).toMatchObject({
            code: 'UNAVAILABLE',
            reason: 'quota_policy_unavailable',
        })

        const fallback = await failUsage(service.get(call, {}), {
            gateway: { getUsage: () => Effect.succeed(read) },
            quotaPolicy: {
                syncIfNeeded: () =>
                    Effect.succeed(
                        defaultResolution({ source: 'default_fallback' })
                    ),
            },
        })
        expect(fallback).toBeInstanceOf(RuntimeUsageQuotaPolicyUnavailableError)
        expect(fallback).toMatchObject({
            code: 'UNAVAILABLE',
            reason: 'quota_policy_unavailable',
        })
    })
})
