import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { NodeState } from '../../node/services/node-state/node-state.service'
import { RuntimeAccessLogService } from '../services/runtime-access-log.service'
import {
    RuntimePeerGateway,
    RuntimePeerGatewayError,
    type RuntimePeerGatewayShape,
} from '../services/runtime-peer-gateway.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeH05AccessLogController } from './runtime-h05-access-log.controller'

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'svc_api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['identity', 'access_log.read'],
    expiresAt: 4_102_444_800_000,
}

const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const SOURCES_OUTPUT = {
    sources: [
        {
            source: 'traefik' as const,
            available: false,
            status: 'refused' as const,
            reason: 'access_log_source_unconfigured',
            dependency: 'traefik-access-log',
            manualPath: 'Configure ingress',
        },
        {
            source: 'docker' as const,
            available: true,
            status: 'available' as const,
            eventCount: 2,
        },
        {
            source: 'kubernetes' as const,
            available: false,
            status: 'not_checked' as const,
        },
        {
            source: 'nomad' as const,
            available: false,
            status: 'not_checked' as const,
        },
    ],
    generatedAt: '2026-12-16T00:00:00.000Z',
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
    readonly accessLogService?: Record<string, unknown>
}) {
    const context = Context.make(
        RuntimeService,
        fakeRuntime(options.features ?? ['identity', 'access_log'])
    ).pipe(
        Context.add(
            RuntimeAccessLogService,
            (options.accessLogService ?? {
                sources: vi.fn(),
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

describe('RuntimeH05AccessLogController sources', () => {
    const controller = new RuntimeH05AccessLogController()

    it('requires access_log feature and access_log.read scope', async () => {
        const sources = vi.fn(() => Effect.succeed(SOURCES_OUTPUT))
        const missingScope = await callProcedure(
            controller.sources(),
            {},
            contextFor({
                scopes: ['identity'],
                accessLogService: { sources },
            })
        ).catch((cause: unknown) => cause)
        expect(missingScope).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })
        expect(sources).not.toHaveBeenCalled()

        const featureOff = await callProcedure(
            controller.sources(),
            {},
            contextFor({
                features: ['identity'],
                accessLogService: { sources },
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
    })

    it('delegates sources and maps 503 domain failures', async () => {
        const sources = vi.fn(() => Effect.succeed(SOURCES_OUTPUT))
        const output = await callProcedure<typeof SOURCES_OUTPUT>(
            controller.sources(),
            {},
            contextFor({ accessLogService: { sources } })
        )
        expect(output).toEqual(SOURCES_OUTPUT)
        expect(sources).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: 'req-1',
                traceparent: TRACEPARENT,
            })
        )

        const unavailable = await callProcedure(
            controller.sources(),
            {},
            contextFor({
                accessLogService: {
                    sources: () =>
                        Effect.fail(
                            new RuntimePeerGatewayError(
                                'UNAVAILABLE',
                                503,
                                'access_log_unavailable',
                                'Access log store unavailable'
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

describe('node-agent RuntimeAccessLogService sources delegation', () => {
    it('delegates to the peer gateway and fails honestly when absent', async () => {
        const queryAccessLogSources = vi.fn(() =>
            Effect.succeed(SOURCES_OUTPUT)
        )
        const gateway = {
            mintAssertion: vi.fn(),
            verifyAssertion: vi.fn(),
            queryAccessLog: vi.fn(),
            queryAccessLogSources,
        } as unknown as RuntimePeerGatewayShape
        const call = {
            workload: PRINCIPAL,
            requestId: 'req-1',
            traceparent: TRACEPARENT,
        }
        const service = new RuntimeAccessLogService.live()
        const result = await Effect.runPromise(
            service
                .sources(call)
                .pipe(
                    Effect.provideService(RuntimePeerGateway, gateway),
                    Effect.provideService(NodeState, {} as never)
                )
        )
        expect(result).toEqual(SOURCES_OUTPUT)
        expect(queryAccessLogSources).toHaveBeenCalledWith(call)

        const missing = {
            mintAssertion: vi.fn(),
            verifyAssertion: vi.fn(),
            queryAccessLog: vi.fn(),
        } as unknown as RuntimePeerGatewayShape
        const error = await Effect.runPromise(
            service
                .sources(call)
                .pipe(
                    Effect.provideService(RuntimePeerGateway, missing),
                    Effect.provideService(NodeState, {} as never),
                    Effect.flip
                )
        )
        expect(error).toMatchObject({
            code: 'UNAVAILABLE',
            reason: 'access_log_sources_unavailable',
        })
    })
})
