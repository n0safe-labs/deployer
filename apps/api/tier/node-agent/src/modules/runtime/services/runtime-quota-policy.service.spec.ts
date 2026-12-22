import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    RateLimitUnavailableError,
    type UnixRateLimitInput,
    type WorkloadPrincipal,
} from '@deployer/effect-unix'
import { RUNTIME_USAGE_QUOTA_DEFAULTS } from '@deployer/runtime-app-contracts'

import { openRuntimeGovernanceStore } from '../../../local/runtime-audit-store/runtime-audit-store'
import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
} from './runtime-domain-gateway.service'
import {
    RuntimeGovernanceGateway,
    RuntimeGovernanceUnavailableError,
    type RuntimeQuotaEffectivePolicy,
} from './runtime-governance-gateway.service'
import {
    RuntimeQuotaPolicyService,
    runtimeQuotaSummaryFromResolution,
} from './runtime-quota-policy.service'
import {
    RUNTIME_QUOTA_DEFAULTS,
    RuntimeQuotaService,
    runtimeQuotaWorkloadKey,
    type RuntimeQuotaConfig,
} from './runtime-quota.service'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-quota-policy-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const workload: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'svc-api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['identity'],
    expiresAt: 4_102_444_800_000,
}

const call: RuntimeDomainCall = {
    workload,
    requestId: 'req-1',
}

const input = (
    overrides: Partial<UnixRateLimitInput> = {}
): UnixRateLimitInput => ({
    workloadId: workload.workloadId,
    deploymentId: workload.deploymentId,
    serviceId: workload.serviceId,
    projectId: workload.projectId,
    environment: workload.environment,
    node: workload.node,
    method: 'GET',
    pathname: '/api/v1/meta',
    procedure: '/v1/meta',
    mutation: false,
    stream: false,
    requestId: 'req-1',
    ...overrides,
})

const policyConfig = (
    overrides: Partial<RuntimeQuotaConfig> = {}
): RuntimeQuotaConfig => ({
    requestWindowMs: 60_000,
    requestMax: 5,
    mutationWindowMs: 60_000,
    mutationMax: 2,
    maxConcurrency: 1,
    maxStreams: 1,
    leaseRetryAfterMs: 250,
    ...overrides,
})

const effective = (
    config: RuntimeQuotaConfig,
    overrides: Partial<RuntimeQuotaEffectivePolicy> = {}
): RuntimeQuotaEffectivePolicy => ({
    config,
    source: 'policy',
    policyId: 'policy-1',
    scopeKind: 'service',
    scopeRef: 'svc-api',
    revision: 4,
    ...overrides,
})

function makePolicy(
    fetch: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeQuotaEffectivePolicy,
        RuntimeGovernanceUnavailableError
    >,
    options: {
        readonly failureMode?: 'fail_closed' | 'fallback_default'
        readonly cacheTtlMs?: number
        readonly now?: () => number
        readonly syncEnabled?: boolean
    } = {}
) {
    const gateway = {
        effectiveQuotaPolicy: vi.fn(fetch),
    } as unknown as RuntimeGovernanceGateway['Service']
    const policy = new RuntimeQuotaPolicyService.live(options)
    const provide = <A, E>(
        effect: Effect.Effect<A, E, unknown>
    ): Effect.Effect<A, E> =>
        effect.pipe(
            Effect.provideService(RuntimeGovernanceGateway, gateway),
            Effect.provideService(RuntimeDomainGateway, {} as never),
            Effect.provideService(NodeState, {} as never)
        ) as Effect.Effect<A, E>
    return { policy, gateway, provide }
}

describe('RuntimeQuotaPolicyService', () => {
    it('syncs and caches the effective policy, exposing source/revision', async () => {
        let now = 1_000
        const config = policyConfig()
        const { policy, provide, gateway } = makePolicy(
            () => Effect.succeed(effective(config)),
            { now: () => now }
        )

        const synced = await run(provide(policy.sync(call)))
        expect(synced).toMatchObject({
            config,
            source: 'policy',
            policyId: 'policy-1',
            scopeKind: 'service',
            scopeRef: 'svc-api',
            revision: 4,
            fetchedAt: 1_000,
        })
        expect(policy.cached(input())).toMatchObject({ revision: 4 })
        expect(gateway.effectiveQuotaPolicy).toHaveBeenCalledTimes(1)

        // A second sync refreshes the revision/config without another call.
        now = 2_000
        await run(provide(policy.sync(call)))
        expect(gateway.effectiveQuotaPolicy).toHaveBeenCalledTimes(2)
    })

    it('replaces static defaults per workload in RuntimeQuotaService and enforces concurrency', async () => {
        const dir = freshDir()
        const store = await openRuntimeGovernanceStore(dir)
        const config = policyConfig({
            requestMax: 100,
            maxConcurrency: 1,
            maxStreams: 1,
        })
        const now = 1_700_000_000_000
        const { policy, provide } = makePolicy(
            () => Effect.succeed(effective(config)),
            { now: () => now }
        )
        await run(provide(policy.sync(call)))
        const quota = new RuntimeQuotaService.live(store, {
            now: () => now,
            resolveConfig: policy.resolveConfig,
        })

        const first = await run(quota.check(input()))
        expect(first).toMatchObject({ allowed: true })
        if (!first.allowed) throw new Error('expected lease')
        const refused = await run(quota.check(input()))
        expect(refused).toMatchObject({
            allowed: false,
            code: 'QUOTA_EXCEEDED',
            message: 'Concurrency quota exceeded',
            retryAfterMs: 250,
        })
        await run(quota.release({ ...input(), leaseId: first.leaseId }))
        expect(await run(quota.check(input()))).toMatchObject({ allowed: true })

        // A workload without a synced policy fails closed (no static fallback).
        const other = input({ workloadId: 'other:production' })
        const failure = await run(quota.check(other).pipe(Effect.flip))
        expect(failure).toBeInstanceOf(RateLimitUnavailableError)
        await run(store.close())
    })

    it('uses the runtime default source when no policy is configured', async () => {
        const { policy, provide } = makePolicy(() =>
            Effect.succeed(
                effective(RUNTIME_QUOTA_DEFAULTS, {
                    source: 'default',
                    policyId: null,
                    scopeKind: null,
                    scopeRef: null,
                    revision: null,
                })
            )
        )
        const synced = await run(provide(policy.sync(call)))
        expect(synced).toMatchObject({
            source: 'default',
            policyId: null,
            revision: null,
            config: RUNTIME_QUOTA_DEFAULTS,
        })
        const resolved = await run(policy.resolveConfig(input()))
        expect(resolved).toEqual(RUNTIME_QUOTA_DEFAULTS)
    })

    it('fails closed with a typed error when the policy source is unavailable', async () => {
        const { policy, provide } = makePolicy(() =>
            Effect.fail(new RuntimeGovernanceUnavailableError('network'))
        )
        const syncError = await run(
            provide(policy.sync(call)).pipe(Effect.flip)
        )
        expect(syncError).toBeInstanceOf(RuntimeGovernanceUnavailableError)
        const resolveError = await run(
            policy.resolveConfig(input()).pipe(Effect.flip)
        )
        expect(resolveError).toBeInstanceOf(RateLimitUnavailableError)
        expect(resolveError).toMatchObject({
            status: 503,
            code: 'RATE_LIMIT_UNAVAILABLE',
        })
    })

    it('can fall back to visible default_fallback limits when configured', async () => {
        const { policy, provide } = makePolicy(
            () => Effect.fail(new RuntimeGovernanceUnavailableError('timeout')),
            { failureMode: 'fallback_default', now: () => 42 }
        )
        const synced = await run(provide(policy.sync(call)))
        expect(synced).toMatchObject({
            source: 'default_fallback',
            config: RUNTIME_QUOTA_DEFAULTS,
            revision: null,
            fetchedAt: 42,
        })
        expect(policy.cached(input())?.source).toBe('default_fallback')
        expect(await run(policy.resolveConfig(input()))).toEqual(
            RUNTIME_QUOTA_DEFAULTS
        )
    })

    it('expires a stale cached policy instead of silently reusing it', async () => {
        let now = 1_000
        const config = policyConfig()
        const { policy, provide } = makePolicy(
            () => Effect.succeed(effective(config)),
            { cacheTtlMs: 1_000, now: () => now }
        )
        await run(provide(policy.sync(call)))
        now = 2_001
        const failure = await run(
            policy.resolveConfig(input()).pipe(Effect.flip)
        )
        expect(failure).toBeInstanceOf(RateLimitUnavailableError)
        policy.invalidate()
        expect(policy.cached(input())).toBeNull()
    })

    it('uses the workload-keyed config only for the matching deployment', async () => {
        const config = policyConfig({ requestMax: 2 })
        const { policy, provide } = makePolicy(() =>
            Effect.succeed(effective(config))
        )
        await run(provide(policy.sync(call)))
        expect(policy.cached(input())?.workloadKey).toBe(
            runtimeQuotaWorkloadKey({
                workloadId: workload.workloadId,
                deploymentId: workload.deploymentId,
            })
        )
        expect(policy.cached(input({ deploymentId: 'dep-2' }))).toBeNull()
    })

    it('does not call the remote source when syncEnabled is false', async () => {
        const fetch = vi.fn(() => Effect.succeed(effective(policyConfig())))
        const { policy, provide, gateway } = makePolicy(fetch, {
            failureMode: 'fail_closed',
            syncEnabled: false,
            now: () => 42,
        })
        expect(policy.syncEnabled).toBe(false)
        const cheapest = await run(provide(policy.syncIfNeeded(call)))
        expect(cheapest).toBeNull()
        expect(gateway.effectiveQuotaPolicy).not.toHaveBeenCalled()
        expect(await run(policy.resolveConfig(input()))).toEqual(
            RUNTIME_QUOTA_DEFAULTS
        )
        expect(await run(provide(policy.sync(call)))).toMatchObject({
            source: 'default',
            config: RUNTIME_QUOTA_DEFAULTS,
            policyId: null,
            revision: null,
        })
        expect(gateway.effectiveQuotaPolicy).not.toHaveBeenCalled()
    })

    it('maps resolution sources to honest summary metadata', () => {
        const policySummary = runtimeQuotaSummaryFromResolution({
            config: policyConfig(),
            source: 'policy',
            policyId: 'policy-1',
            scopeKind: 'service',
            scopeRef: 'svc-api',
            revision: 4,
            fetchedAt: Date.parse('2026-01-01T00:00:00.000Z'),
            workloadKey: 'key',
        })
        expect(policySummary).toEqual({
            source: 'runtime_policy',
            requestWindowMs: 60_000,
            requestMax: 5,
            mutationWindowMs: 60_000,
            mutationMax: 2,
            maxConcurrency: 1,
            maxStreams: 1,
            policyId: 'policy-1',
            scopeKind: 'service',
            scopeRef: 'svc-api',
            revision: 4,
            fetchedAt: '2026-01-01T00:00:00.000Z',
        })
        expect(
            runtimeQuotaSummaryFromResolution({
                config: RUNTIME_QUOTA_DEFAULTS,
                source: 'default',
                policyId: null,
                scopeKind: null,
                scopeRef: null,
                revision: null,
                fetchedAt: 42,
                workloadKey: 'key',
            })
        ).toEqual({
            ...RUNTIME_USAGE_QUOTA_DEFAULTS,
        })
        expect(
            runtimeQuotaSummaryFromResolution({
                config: RUNTIME_QUOTA_DEFAULTS,
                source: 'default_fallback',
                policyId: null,
                scopeKind: null,
                scopeRef: null,
                revision: null,
                fetchedAt: 42,
                workloadKey: 'key',
            })
        ).toBeNull()
    })
})

describe('RuntimeGovernanceGateway', () => {
    it('calls the workload-assertion quota policy route and validates the response', async () => {
        const config = policyConfig()
        const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
            expect(url).toBe('http://runtime.test/app/v1/runtime/quota-policy')
            expect(init?.method).toBe('GET')
            expect(
                (init?.headers as Record<string, string>)['x-request-id']
            ).toBe('req-1')
            expect((init?.headers as Record<string, string>).traceparent).toBe(
                '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
            )
            return Promise.resolve(
                new Response(
                    JSON.stringify({
                        config,
                        source: 'policy',
                        policyId: 'policy-1',
                        scopeKind: 'workload',
                        scopeRef: 'api:production',
                        revision: 2,
                    }),
                    {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    }
                )
            )
        })
        const gateway = new RuntimeGovernanceGateway.live({
            origin: 'http://runtime.test',
            fetchImpl,
            mintAssertion: () => Effect.succeed('signed-assertion'),
        })

        const result = await run(
            gateway
                .effectiveQuotaPolicy({
                    ...call,
                    traceparent:
                        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
                })
                .pipe(
                    Effect.provideService(RuntimeDomainGateway, {} as never),
                    Effect.provideService(NodeState, {} as never)
                )
        )
        expect(result).toMatchObject({
            config,
            source: 'policy',
            revision: 2,
        })
        expect(fetchImpl).toHaveBeenCalledTimes(1)
    })

    it('fails with a typed error on non-2xx, malformed JSON or invalid response', async () => {
        const cases: readonly {
            readonly response: () => Promise<Response>
            readonly reason: string
        }[] = [
            {
                response: () =>
                    Promise.resolve(new Response('no', { status: 503 })),
                reason: 'http_status',
            },
            {
                response: () =>
                    Promise.resolve(new Response('{broken', { status: 200 })),
                reason: 'invalid_response',
            },
            {
                response: () =>
                    Promise.resolve(
                        new Response(JSON.stringify({ nope: true }), {
                            status: 200,
                        })
                    ),
                reason: 'invalid_response',
            },
        ]
        for (const testCase of cases) {
            const gateway = new RuntimeGovernanceGateway.live({
                origin: 'http://runtime.test',
                fetchImpl: testCase.response,
                mintAssertion: () => Effect.succeed('signed-assertion'),
            })
            const error = await run(
                gateway
                    .effectiveQuotaPolicy(call)
                    .pipe(
                        Effect.provideService(
                            RuntimeDomainGateway,
                            {} as never
                        ),
                        Effect.provideService(NodeState, {} as never),
                        Effect.flip
                    )
            )
            expect(error).toBeInstanceOf(RuntimeGovernanceUnavailableError)
            expect(error).toMatchObject({ reason: testCase.reason })
        }
    })
})
