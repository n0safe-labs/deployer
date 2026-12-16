import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { RuntimeAccessLogService } from '../services/runtime-access-log.service'
import { RuntimePeerGatewayError } from '../services/runtime-peer-gateway.service'
import { RuntimePeerService } from '../services/runtime-peer.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeAccessLogController } from './runtime-access-log.controller'
import { RuntimePeerController } from './runtime-peer.controller'

import type { RuntimePeerCall } from '../services/runtime-peer-gateway.service'

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'svc_api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['auth.peer', 'auth.verify', 'access_log.read'],
    expiresAt: 4_102_444_800_000,
}

const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const MINT_OUTPUT = {
    assertion: 'payload.signature',
    tokenType: 'Bearer' as const,
    audience: 'peer',
    sourceServiceId: 'svc_api',
    targetServiceId: 'svc_other',
    expiresAt: '2026-12-16T00:01:00.000Z',
    keyId: 'pk_1',
    keyGeneration: 1,
}

const VERIFY_OUTPUT = {
    verified: true as const,
    audience: 'peer',
    sourceServiceId: 'svc_other',
    targetServiceId: 'svc_api',
    organizationId: PRINCIPAL.organizationId ?? '',
    projectId: 'proj-1',
    environmentId: PRINCIPAL.environmentId ?? '',
    environment: 'production',
    deploymentId: 'dep-1',
    workloadId: 'wl_other',
    scopes: ['peer.read'],
    keyId: 'pk_1',
    keyGeneration: 1,
    jti: 'jti_1',
    requestId: 'req-1',
    traceparent: null,
    issuedAt: '2026-12-16T00:00:00.000Z',
    expiresAt: '2026-12-16T00:01:00.000Z',
}

const ACCESS_LOG_OUTPUT = {
    serviceId: 'svc_api',
    window: '1h' as const,
    from: '2026-12-15T23:00:00.000Z',
    to: '2026-12-16T00:00:00.000Z',
    generatedAt: '2026-12-16T00:00:00.000Z',
    totalRequests: 0,
    sampleCount: 0,
    truncated: false,
    nextCursor: null,
    statusClasses: { '1xx': 0, '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 },
    hostnames: [],
    paths: [],
    latency: {
        count: 0,
        avgMs: null,
        p50Ms: null,
        p95Ms: null,
        maxMs: null,
        buckets: [],
    },
    events: [],
}

function fakeRuntime(features: readonly string[]): RuntimeServiceShape {
    return {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: features as never,
            }),
    } as unknown as RuntimeServiceShape
}

function contextFor(options: {
    readonly features?: readonly string[]
    readonly scopes?: readonly string[]
    readonly peerService?: Record<string, unknown>
    readonly accessLogService?: Record<string, unknown>
}) {
    const context = Context.make(
        RuntimeService,
        fakeRuntime(options.features ?? ['identity', 'auth', 'access_log'])
    )
        .pipe(
            Context.add(
                RuntimePeerService,
                (options.peerService ?? {
                    mint: vi.fn(),
                    verify: vi.fn(),
                }) as never
            )
        )
        .pipe(
            Context.add(
                RuntimeAccessLogService,
                (options.accessLogService ?? {
                    query: vi.fn(),
                }) as never
            )
        )
    return {
        'effect/context': context,
        workload: {
            ...PRINCIPAL,
            scopes: options.scopes ?? PRINCIPAL.scopes,
        },
        request: { headers: {} },
        requestId: 'req-1',
        traceparent: TRACEPARENT,
    }
}

describe('RuntimePeerController runtime door gates and delegation', () => {
    const controller = new RuntimePeerController()

    it('requires auth feature and auth.peer/auth.verify scopes', async () => {
        const mint = vi.fn(() => Effect.succeed(MINT_OUTPUT))
        const verify = vi.fn(() => Effect.succeed(VERIFY_OUTPUT))

        const missingScope = await callProcedure(
            controller.peerAssertion(),
            {
                audience: 'peer',
                targetServiceId: 'svc_other',
                scopes: ['peer.read'],
            },
            contextFor({
                scopes: ['identity'],
                peerService: { mint, verify },
            })
        ).catch((cause: unknown) => cause)
        expect(missingScope).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })
        expect(mint).not.toHaveBeenCalled()

        const missingVerifyScope = await callProcedure(
            controller.peerVerify(),
            { assertion: 'payload.signature', audience: 'peer' },
            contextFor({
                scopes: ['auth.peer'],
                peerService: { mint, verify },
            })
        ).catch((cause: unknown) => cause)
        expect(missingVerifyScope).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })
        expect(verify).not.toHaveBeenCalled()

        const featureOff = await callProcedure(
            controller.peerAssertion(),
            {
                audience: 'peer',
                targetServiceId: 'svc_other',
                scopes: ['peer.read'],
            },
            contextFor({
                features: ['identity'],
                peerService: { mint, verify },
            })
        ).catch((cause: unknown) => cause)
        expect(featureOff).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                details: { reason: 'feature_unsupported', feature: 'auth' },
            },
        })
        expect(mint).not.toHaveBeenCalled()
    })

    it('delegates mint and verify with the trusted workload call context', async () => {
        const mint = vi.fn((_call: RuntimePeerCall) =>
            Effect.succeed(MINT_OUTPUT)
        )
        const verify = vi.fn((_call: RuntimePeerCall) =>
            Effect.succeed(VERIFY_OUTPUT)
        )
        const output = await callProcedure<typeof MINT_OUTPUT>(
            controller.peerAssertion(),
            {
                audience: 'peer',
                targetServiceId: 'svc_other',
                scopes: ['peer.read'],
            },
            contextFor({ peerService: { mint, verify } })
        )
        expect(output).toEqual(MINT_OUTPUT)
        expect(mint).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: 'req-1',
                traceparent: TRACEPARENT,
                workload: expect.objectContaining({ serviceId: 'svc_api' }),
            }),
            expect.objectContaining({
                audience: 'peer',
                targetServiceId: 'svc_other',
            })
        )

        const verified = await callProcedure<typeof VERIFY_OUTPUT>(
            controller.peerVerify(),
            { assertion: 'payload.signature', audience: 'peer' },
            contextFor({ peerService: { mint, verify } })
        )
        expect(verified).toEqual(VERIFY_OUTPUT)
    })

    it('maps gateway rejections fail-closed to typed contract errors', async () => {
        const mint = vi.fn(() =>
            Effect.fail(
                new RuntimePeerGatewayError(
                    'UNAUTHENTICATED',
                    401,
                    'signature_invalid',
                    'Peer assertion signature is invalid'
                )
            )
        )
        const error = await callProcedure(
            controller.peerAssertion(),
            {
                audience: 'peer',
                targetServiceId: 'svc_other',
                scopes: ['peer.read'],
            },
            contextFor({ peerService: { mint, verify: vi.fn() } })
        ).catch((cause: unknown) => cause)
        expect(error).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: {
                statusCode: 401,
                reason: 'signature_invalid',
                requestId: 'req-1',
                details: {
                    reason: 'signature_invalid',
                    traceparent: TRACEPARENT,
                },
            },
        })
    })
})

describe('RuntimeAccessLogController runtime door gates and delegation', () => {
    const controller = new RuntimeAccessLogController()

    it('requires access_log feature and access_log.read scope', async () => {
        const query = vi.fn(() => Effect.succeed(ACCESS_LOG_OUTPUT))
        const missingScope = await callProcedure(
            controller.query(),
            { query: { window: '1h', limit: 10 } },
            contextFor({
                scopes: ['identity'],
                accessLogService: { query },
            })
        ).catch((cause: unknown) => cause)
        expect(missingScope).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })
        expect(query).not.toHaveBeenCalled()

        const featureOff = await callProcedure(
            controller.query(),
            { query: { window: '1h', limit: 10 } },
            contextFor({
                features: ['identity'],
                accessLogService: { query },
            })
        ).catch((cause: unknown) => cause)
        expect(featureOff).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                details: {
                    reason: 'feature_unsupported',
                    feature: 'access_log',
                },
            },
        })
        expect(query).not.toHaveBeenCalled()
    })

    it('delegates own access-log query and maps 412/503 domain failures', async () => {
        const query = vi.fn(() => Effect.succeed(ACCESS_LOG_OUTPUT))
        const output = await callProcedure<typeof ACCESS_LOG_OUTPUT>(
            controller.query(),
            { query: { window: '1h', limit: 10 } },
            contextFor({ accessLogService: { query } })
        )
        expect(output).toEqual(ACCESS_LOG_OUTPUT)
        expect(query).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: 'req-1',
                traceparent: TRACEPARENT,
            }),
            expect.objectContaining({ window: '1h', limit: 10 })
        )

        const unconfigured = await callProcedure(
            controller.query(),
            { query: { window: '1h', limit: 10 } },
            contextFor({
                accessLogService: {
                    query: () =>
                        Effect.fail(
                            new RuntimePeerGatewayError(
                                'FAILED_PRECONDITION',
                                412,
                                'access_log_source_unconfigured',
                                'Access log source is unconfigured',
                                {
                                    dependency: 'traefik-access-log',
                                    manualPath: 'Configure ingress',
                                }
                            )
                        ),
                },
            })
        ).catch((cause: unknown) => cause)
        expect(unconfigured).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'access_log_source_unconfigured',
                details: {
                    dependency: 'traefik-access-log',
                    manualPath: 'Configure ingress',
                },
            },
        })

        const unavailable = await callProcedure(
            controller.query(),
            { query: { window: '1h', limit: 10 } },
            contextFor({
                accessLogService: {
                    query: () =>
                        Effect.fail(
                            new RuntimePeerGatewayError(
                                'UNAVAILABLE',
                                503,
                                'access_log_unavailable',
                                'Access log store is unavailable'
                            )
                        ),
                },
            })
        ).catch((cause: unknown) => cause)
        expect(unavailable).toMatchObject({
            code: 'UNAVAILABLE',
            data: { statusCode: 503, reason: 'access_log_unavailable' },
        })
    })
})
