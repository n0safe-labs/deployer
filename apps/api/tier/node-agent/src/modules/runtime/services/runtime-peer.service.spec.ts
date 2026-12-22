import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { NodeState } from '../../node/services/node-state/node-state.service'

import { RuntimeAccessLogService } from './runtime-access-log.service'
import {
    RuntimePeerGateway,
    RuntimePeerGatewayError,
    type RuntimePeerGatewayShape,
} from './runtime-peer-gateway.service'
import { RuntimePeerService } from './runtime-peer.service'

import type { RuntimePeerCall } from './runtime-peer-gateway.service'

const CALL: RuntimePeerCall = {
    workload: {
        workloadId: 'wl_api',
        serviceId: 'svc_api',
        deploymentId: 'dep-1',
        projectId: 'proj-1',
        environment: 'production',
        organizationId: '00000000-0000-4000-8000-000000000001',
        environmentId: '00000000-0000-4000-8000-000000000002',
        node: 'node-a',
        scopes: ['auth.peer'],
        expiresAt: 4_102_444_800_000,
    },
    requestId: 'req-1',
    traceparent: null,
}

function gateway(
    overrides: Partial<RuntimePeerGatewayShape> = {}
): RuntimePeerGatewayShape {
    return {
        mintAssertion: vi.fn(() =>
            Effect.succeed({
                assertion: 'payload.signature',
                tokenType: 'Bearer' as const,
                audience: 'peer',
                sourceServiceId: 'svc_api',
                targetServiceId: 'svc_other',
                expiresAt: '2026-12-16T00:01:00.000Z',
                keyId: 'pk_1',
                keyGeneration: 1,
            })
        ),
        verifyAssertion: vi.fn(() =>
            Effect.succeed({
                verified: true as const,
                audience: 'peer',
                sourceServiceId: 'svc_other',
                targetServiceId: 'svc_api',
                organizationId: '00000000-0000-4000-8000-000000000001',
                projectId: 'proj-1',
                environmentId: '00000000-0000-4000-8000-000000000002',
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
            })
        ),
        queryAccessLog: vi.fn(() =>
            Effect.succeed({
                serviceId: 'svc_api',
                window: '1h' as const,
                from: '2026-12-15T23:00:00.000Z',
                to: '2026-12-16T00:00:00.000Z',
                generatedAt: '2026-12-16T00:00:00.000Z',
                totalRequests: 0,
                sampleCount: 0,
                truncated: false,
                nextCursor: null,
                statusClasses: {
                    '1xx': 0,
                    '2xx': 0,
                    '3xx': 0,
                    '4xx': 0,
                    '5xx': 0,
                },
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
            })
        ),
        ...overrides,
    }
}

function provideServices(implementation: RuntimePeerGatewayShape) {
    return <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | RuntimePeerService
            | RuntimeAccessLogService
            | RuntimePeerGateway
            | NodeState
        >
    ) =>
        effect.pipe(
            Effect.provideService(
                RuntimePeerService,
                new RuntimePeerService.live()
            ),
            Effect.provideService(
                RuntimeAccessLogService,
                new RuntimeAccessLogService.live()
            ),
            Effect.provideService(RuntimePeerGateway, implementation),
            Effect.provideService(NodeState, {} as never)
        )
}

describe('node-agent RuntimePeerService and RuntimeAccessLogService', () => {
    it('delegates mint/verify to the runtime domain gateway', async () => {
        const impl = gateway()
        const program = Effect.gen(function* () {
            const peer = yield* RuntimePeerService
            const access = yield* RuntimeAccessLogService
            const minted = yield* peer.mint(CALL, {
                audience: 'peer',
                targetServiceId: 'svc_other',
                scopes: ['peer.read'],
            })
            const verified = yield* peer.verify(CALL, {
                assertion: minted.assertion,
                audience: 'peer',
            })
            const log = yield* access.query(CALL, {
                window: '1h',
                source: 'all',
                limit: 10,
            })
            return { minted, verified, log }
        })
        const result = await Effect.runPromise(
            program.pipe(provideServices(impl))
        )
        expect(result.minted.assertion).toBe('payload.signature')
        expect(result.verified.verified).toBe(true)
        expect(result.log.totalRequests).toBe(0)
        expect(impl.mintAssertion).toHaveBeenCalled()
        expect(impl.verifyAssertion).toHaveBeenCalled()
        expect(impl.queryAccessLog).toHaveBeenCalled()
    })

    it('propagates typed fail-closed gateway errors without fabricating success', async () => {
        const impl = gateway({
            mintAssertion: () =>
                Effect.fail(
                    new RuntimePeerGatewayError(
                        'PERMISSION_DENIED',
                        403,
                        'grant_missing',
                        'No peer grant'
                    )
                ),
        })
        const program = Effect.gen(function* () {
            const peer = yield* RuntimePeerService
            return yield* peer.mint(CALL, {
                audience: 'peer',
                targetServiceId: 'svc_other',
                scopes: ['peer.read'],
            })
        })
        const error = await Effect.runPromise(
            Effect.flip(program.pipe(provideServices(impl)))
        )
        expect(error).toMatchObject({
            code: 'PERMISSION_DENIED',
            statusCode: 403,
            reason: 'grant_missing',
        })
    })
})
