import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import type { UnixAuthInput, WorkloadPrincipal } from '@deployer/effect-unix'
import { UnixAuthError } from '@deployer/effect-unix'

import {
    RuntimeGatewayStore,
    openRuntimeGatewayStore,
} from '../../../local/runtime-audit-store/runtime-gateway-store'

import {
    RuntimeGatewayAppInstanceVerifier,
    type RuntimeGatewayAppInstanceVerifierShape,
} from './runtime-gateway.app-instance-verifier'
import {
    RuntimeGatewayAuthProvider,
    type GatewayWorkloadAuthDelegate,
} from './runtime-gateway.auth-provider'
import { resolveRuntimeGatewayConfig } from './runtime-gateway.rules'
import {
    RuntimeGatewayService,
    RuntimeGatewayServiceImpl,
} from './runtime-gateway.service'

const dirs: string[] = []
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const workloadPrincipal: WorkloadPrincipal = {
    workloadId: 'wl-1',
    serviceId: 'svc-api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: 'org-1',
    node: 'node-a',
    scopes: ['identity', 'logs.read'],
    expiresAt: 2_000_000_000_000,
}

describe('RuntimeGatewayAuthProvider', () => {
    it('verifies dgs session tokens into a workload principal and delegates other tokens', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'runtime-gateway-auth-'))
        dirs.push(dir)
        const store = await openRuntimeGatewayStore(dir)
        const service = new RuntimeGatewayServiceImpl({
            config: resolveRuntimeGatewayConfig({
                RUNTIME_GATEWAY_ENABLED: 'true',
                RUNTIME_GATEWAY_ALLOW_INSECURE_LOOPBACK_DEV: 'true',
            }),
            workloadVerifier: {
                verify: () => Effect.succeed(workloadPrincipal),
            },
            nodeId: 'node-a',
        })
        const appVerifier: RuntimeGatewayAppInstanceVerifierShape = {
            verify: (input) =>
                Effect.succeed(
                    input.token === 'app-token'
                        ? {
                              ok: true as const,
                              instance: {
                                  appInstanceId:
                                      '00000000-0000-4000-8000-000000000011',
                                  label: 'external-app',
                                  kind: 'external' as const,
                                  scopes: ['logs.read'],
                                  tokenGeneration: 1,
                                  expiresAt: '2027-01-01T00:00:00.000Z',
                              },
                          }
                        : { ok: false as const, reason: 'unknown' }
                ),
        }
        const run = <A, E>(effect: Effect.Effect<A, E, any>) =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(RuntimeGatewayStore, store),
                    Effect.provideService(RuntimeGatewayService, service),
                    Effect.provideService(
                        RuntimeGatewayAppInstanceVerifier,
                        appVerifier
                    )
                ) as Effect.Effect<A, E>
            )

        const workloadSession = await run(
            service.exchange({
                token: 'h.p.s',
                input: { scopes: ['logs.read'] },
                requestId: 'req-1',
            })
        )
        const appSession = await run(
            service.exchange({
                token: 'app-token',
                input: {},
                requestId: 'req-2',
            })
        )

        let delegateCalls = 0
        const delegate: GatewayWorkloadAuthDelegate = {
            verify: (input: UnixAuthInput) => {
                delegateCalls += 1
                if (input.token === 'direct-token') {
                    return Effect.succeed(workloadPrincipal)
                }
                return Effect.fail(
                    new UnixAuthError({
                        status: 401,
                        code: 'WORKLOAD_TOKEN_MISSING',
                        message: 'missing',
                    })
                )
            },
        }
        const provider = new RuntimeGatewayAuthProvider(delegate)
        const input = (token: string | undefined): UnixAuthInput => ({
            token,
            headers: {},
            signal: new AbortController().signal,
        })

        const resolved = await run(
            provider.verify(input(workloadSession.token))
        )
        expect(resolved).toMatchObject({
            workloadId: 'wl-1',
            serviceId: 'svc-api',
            deploymentId: 'dep-1',
            projectId: 'proj-1',
            environment: 'production',
            organizationId: 'org-1',
            node: 'node-a',
            scopes: ['logs.read'],
        })
        expect(resolved.expiresAt).toBe(Date.parse(workloadSession.expiresAt))
        expect(delegateCalls).toBe(0)

        const direct = await run(provider.verify(input('direct-token')))
        expect(direct).toEqual(workloadPrincipal)
        expect(delegateCalls).toBe(1)
        const missing = await run(
            Effect.match(provider.verify(input(undefined)), {
                onFailure: (error) => ({ ok: false as const, error }),
                onSuccess: () => ({ ok: true as const }),
            })
        )
        expect(missing).toMatchObject({
            ok: false,
            error: { status: 401, code: 'WORKLOAD_TOKEN_MISSING' },
        })
        expect(delegateCalls).toBe(2)

        const appDenied = await run(
            Effect.match(provider.verify(input(appSession.token)), {
                onFailure: (error) => ({ ok: false as const, error }),
                onSuccess: () => ({ ok: true as const }),
            })
        )
        expect(appDenied).toMatchObject({
            ok: false,
            error: { status: 403, code: 'GATEWAY_WORKLOAD_PRINCIPAL_REQUIRED' },
        })

        const invalid = await run(
            Effect.match(provider.verify(input('dgs_invalid')), {
                onFailure: (error) => ({ ok: false as const, error }),
                onSuccess: () => ({ ok: true as const }),
            })
        )
        expect(invalid).toMatchObject({
            ok: false,
            error: { status: 401, code: 'GATEWAY_SESSION_INVALID' },
        })

        await run(
            service.revoke(
                { sessionId: workloadSession.sessionId },
                await run(service.sessionFromToken(workloadSession.token)),
                'req-revoke'
            )
        )
        const revoked = await run(
            Effect.match(provider.verify(input(workloadSession.token)), {
                onFailure: (error) => ({ ok: false as const, error }),
                onSuccess: () => ({ ok: true as const }),
            })
        )
        expect(revoked).toMatchObject({
            ok: false,
            error: { status: 401, code: 'GATEWAY_SESSION_REVOKED' },
        })
        await run(store.close())
    })
})
