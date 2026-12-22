import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import type { UnixAuthInput, WorkloadPrincipal } from '@deployer/effect-unix'
import { UnixAuthError } from '@deployer/effect-unix'
import {
    runtimeGatewaySessionSchema,
    runtimeGatewayTokenExchangeSchema,
    type RuntimeGatewayTokenExchangeInput,
} from '@deployer/runtime-app-contracts'

import {
    openRuntimeGovernanceStore,
    type RuntimeGovernanceStoreShape,
} from '../../../local/runtime-audit-store/runtime-audit-store'
import {
    RuntimeGatewayStore,
    openRuntimeGatewayStore,
    type RuntimeGatewayStoreShape,
} from '../../../local/runtime-audit-store/runtime-gateway-store'
import { RuntimeAuditService } from '../services/runtime-audit.service'

import {
    RuntimeGatewayAppInstanceVerifier,
    type RuntimeGatewayAppInstanceVerifierShape,
} from './runtime-gateway.app-instance-verifier'
import { RuntimeGatewayError } from './runtime-gateway.errors'
import { resolveRuntimeGatewayConfig } from './runtime-gateway.rules'
import {
    RuntimeGatewayServiceImpl,
    RuntimeGatewayService,
    type RuntimeGatewayServiceOptions,
} from './runtime-gateway.service'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-gateway-service-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const config = (overrides: Record<string, string> = {}) =>
    resolveRuntimeGatewayConfig({
        RUNTIME_GATEWAY_ENABLED: 'true',
        RUNTIME_GATEWAY_ALLOW_INSECURE_LOOPBACK_DEV: 'true',
        RUNTIME_GATEWAY_AUDIENCE: 'runtime-gateway',
        ...overrides,
    })

const workloadPrincipal = (
    overrides: Partial<WorkloadPrincipal> = {}
): WorkloadPrincipal => ({
    workloadId: 'wl-1',
    serviceId: 'svc-api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: 'org-1',
    node: 'node-1',
    scopes: ['identity', 'logs.read', 'config.read'],
    expiresAt: 2_000_000_000_000,
    ...overrides,
})

type Harness = {
    readonly store: RuntimeGatewayStoreShape
    readonly governance: RuntimeGovernanceStoreShape
    readonly audit: RuntimeAuditService['Service']
    readonly service: RuntimeGatewayServiceImpl
    readonly setNow: (millis: number) => void
    readonly verifyCalls: UnixAuthInput[]
    readonly appVerifier: RuntimeGatewayAppInstanceVerifierShape
    readonly run: <A, E>(effect: Effect.Effect<A, E, any>) => Promise<A>
    readonly auditEvents: () => Promise<
        readonly {
            workloadId: string
            serviceId: string
            action: string
            scope: string | null
            decision: string
            status: number | null
            errorCode: string | null
        }[]
    >
    readonly close: () => Promise<void>
}

async function harness(
    overrides: {
        readonly config?: Record<string, string>
        readonly now?: number
        readonly workloadVerify?: RuntimeGatewayServiceOptions['workloadVerifier']
        readonly appVerifier?: RuntimeGatewayAppInstanceVerifierShape
        readonly useAudit?: boolean
    } = {}
): Promise<Harness> {
    const dir = freshDir()
    const store = await openRuntimeGatewayStore(dir)
    const governance = await openRuntimeGovernanceStore(freshDir())
    const audit = new RuntimeAuditService.live(governance)
    let now = overrides.now ?? 1_700_000_000_000
    const verifyCalls: UnixAuthInput[] = []
    const workloadVerifier = overrides.workloadVerify ?? {
        verify: (input: UnixAuthInput) => {
            verifyCalls.push(input)
            if (input.token === 'header.payload.signature') {
                return Effect.succeed(workloadPrincipal())
            }
            return Effect.fail(
                new UnixAuthError({
                    status: 401,
                    code: 'WORKLOAD_TOKEN_SIGNATURE_INVALID',
                    message: 'bad signature',
                })
            )
        },
    }
    const appVerifier = overrides.appVerifier ?? {
        verify: (input: { readonly token: string }) =>
            Effect.gen(function* () {
                if (input.token === 'app-token-ok') {
                    return {
                        ok: true as const,
                        instance: {
                            appInstanceId:
                                '00000000-0000-4000-8000-000000000011',
                            label: 'external-app',
                            kind: 'external' as const,
                            scopes: ['app-instance:heartbeat', 'logs.read'],
                            tokenGeneration: 1,
                            expiresAt: '2027-01-01T00:00:00.000Z',
                        },
                    }
                }
                if (input.token === 'app-token-empty-scopes') {
                    return {
                        ok: true as const,
                        instance: {
                            appInstanceId:
                                '00000000-0000-4000-8000-000000000012',
                            label: 'no-scope-app',
                            kind: 'external' as const,
                            scopes: ['app-instance:heartbeat'],
                            tokenGeneration: 2,
                            expiresAt: '2027-01-01T00:00:00.000Z',
                        },
                    }
                }
                if (input.token === 'app-token-down') {
                    return yield* Effect.fail(
                        new RuntimeGatewayError({
                            status: 503,
                            code: 'UNAVAILABLE',
                            reason: 'gateway_app_instance_verifier_unavailable',
                            message: 'verifier unavailable',
                            dependency: 'runtime-domain',
                            manualPath: 'configure runtime origin',
                        })
                    )
                }
                return {
                    ok: false as const,
                    reason: 'unknown',
                }
            }),
    }
    const service = new RuntimeGatewayServiceImpl({
        config: config(overrides.config),
        workloadVerifier,
        now: () => now,
        nodeId: 'node-1',
    })
    const run = <A, E>(effect: Effect.Effect<A, E, any>) => {
        let program = effect.pipe(
            Effect.provideService(RuntimeGatewayStore, store),
            Effect.provideService(
                RuntimeGatewayAppInstanceVerifier,
                appVerifier
            ),
            Effect.provideService(RuntimeGatewayService, service)
        )
        if (overrides.useAudit !== false) {
            program = program.pipe(
                Effect.provideService(RuntimeAuditService, audit)
            )
        }
        return Effect.runPromise(program as Effect.Effect<A, E>)
    }
    return {
        store,
        governance,
        audit,
        service,
        setNow: (millis) => {
            now = millis
        },
        verifyCalls,
        appVerifier,
        run,
        auditEvents: () => run(audit.events()),
        close: async () => {
            await run(store.close())
            await run(governance.close())
        },
    }
}

const iso = (millis: number) => new Date(millis).toISOString()

const either = <A, E>(effect: Effect.Effect<A, E, any>) =>
    Effect.match(effect, {
        onFailure: (left) => ({ _tag: 'Left' as const, left }),
        onSuccess: (right) => ({ _tag: 'Right' as const, right }),
    })

describe('RuntimeGatewayService exchange', () => {
    it('exchanges a workload token into a scoped, hashed session and audits it', async () => {
        const h = await harness()
        const now = 1_700_000_000_000
        const result = await h.run(
            h.service.exchange({
                token: 'header.payload.signature',
                input: {
                    audience: 'runtime-gateway',
                    scopes: ['logs.read', 'identity'],
                    ttlSeconds: 120,
                    nonce: 'nonce-1',
                },
                requestId: 'req-exchange-1',
            })
        )
        expect(
            runtimeGatewayTokenExchangeSchema.safeParse(result).success
        ).toBe(true)
        expect(result).toMatchObject({
            tokenType: 'Bearer',
            principalKind: 'workload',
            workloadId: 'wl-1',
            serviceId: 'svc-api',
            deploymentId: 'dep-1',
            appInstanceId: null,
            appInstanceLabel: null,
            organizationId: 'org-1',
            nodeId: 'node-1',
            audience: 'runtime-gateway',
            scopes: ['logs.read', 'identity'],
            issuedAt: iso(now),
            expiresAt: iso(now + 120_000),
        })
        expect(result.token).toMatch(/^dgs_/)
        expect(h.verifyCalls).toHaveLength(1)
        expect(h.verifyCalls[0]?.token).toBe('header.payload.signature')

        const tokenHash = createHash('sha256')
            .update(result.token, 'utf8')
            .digest('hex')
        const stored = await h.run(h.store.findSessionByTokenHash(tokenHash))
        expect(stored).toMatchObject({
            sessionId: result.sessionId,
            jti: result.jti,
            principalKind: 'workload',
            projectId: 'proj-1',
            environment: 'production',
            scopes: ['logs.read', 'identity'],
        })

        const context = await h.run(h.service.sessionFromToken(result.token))
        expect(context.principal).toMatchObject({
            kind: 'workload',
            workloadId: 'wl-1',
            projectId: 'proj-1',
            environment: 'production',
        })
        const verified = await h.run(
            h.service.verifySessionForAuth(result.token)
        )
        expect(verified.principal).toMatchObject({
            workloadId: 'wl-1',
            serviceId: 'svc-api',
            deploymentId: 'dep-1',
            projectId: 'proj-1',
            environment: 'production',
            node: 'node-1',
            scopes: ['logs.read', 'identity'],
            expiresAt: now + 120_000,
        })
        const view = await h.run(h.service.currentSession(result.sessionId))
        expect(runtimeGatewaySessionSchema.safeParse(view).success).toBe(true)
        expect(view.sessionId).toBe(result.sessionId)
        expect(view).not.toHaveProperty('token')

        const events = await h.auditEvents()
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({
            workloadId: 'wl-1',
            serviceId: 'svc-api',
            action: 'gateway.tokenExchange',
            scope: 'gateway.exchange',
            decision: 'allowed',
            status: 200,
            errorCode: null,
        })
        expect(JSON.stringify(events)).not.toContain(result.token)
        expect(JSON.stringify(events)).not.toContain('header.payload.signature')
        await h.close()
    })

    it('defaults workload scopes to all principal scopes and uses config TTL', async () => {
        const h = await harness()
        const result = await h.run(
            h.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-default',
            })
        )
        expect(result.scopes).toEqual(['identity', 'logs.read', 'config.read'])
        expect(result.expiresAt).toBe(iso(1_700_000_000_000 + 900_000))
        await h.close()
    })

    it('exchanges app-instance tokens, allows empty default scopes and denies invalid scopes', async () => {
        const h = await harness()
        const ok = await h.run(
            h.service.exchange({
                token: 'app-token-ok',
                input: {},
                requestId: 'req-app-1',
            })
        )
        expect(ok).toMatchObject({
            principalKind: 'app_instance',
            workloadId: null,
            serviceId: null,
            deploymentId: null,
            appInstanceId: '00000000-0000-4000-8000-000000000011',
            appInstanceLabel: 'external-app',
            organizationId: null,
            scopes: ['logs.read'],
        })
        expect(runtimeGatewayTokenExchangeSchema.safeParse(ok).success).toBe(
            true
        )
        const appContext = await h.run(h.service.sessionFromToken(ok.token))
        expect(appContext.principal.kind).toBe('app_instance')
        expect(
            (await h.run(h.service.currentSession(ok.sessionId))).sessionId
        ).toBe(ok.sessionId)

        // App-instance session cannot access workload procedures.
        const deniedAuth = await h.run(
            either(h.service.verifySessionForAuth(ok.token))
        )
        expect(deniedAuth._tag).toBe('Left')
        if (deniedAuth._tag === 'Left') {
            expect(deniedAuth.left).toMatchObject({
                status: 403,
                reason: 'gateway_workload_principal_required',
            })
        }

        const emptyScopes = await h.run(
            h.service.exchange({
                token: 'app-token-empty-scopes',
                input: {},
                requestId: 'req-app-2',
            })
        )
        expect(emptyScopes.scopes).toEqual([])
        const emptyView = await h.run(
            h.service.currentSession(emptyScopes.sessionId)
        )
        expect(emptyView.scopes).toEqual([])
        const emptyCtx = await h.run(
            h.service.sessionFromToken(emptyScopes.token)
        )
        expect(
            await h.run(
                h.service.revoke({ all: true }, emptyCtx, 'req-revoke-empty')
            )
        ).toMatchObject({ revoked: 1 })

        const outsideClaims = await h.run(
            either(
                h.service.exchange({
                    token: 'app-token-ok',
                    input: { scopes: ['identity'] },
                    requestId: 'req-app-3',
                })
            )
        )
        expect(outsideClaims._tag).toBe('Left')
        if (outsideClaims._tag === 'Left') {
            expect(outsideClaims.left).toMatchObject({
                status: 403,
                reason: 'gateway_scope_denied',
            })
        }
        const explicitOk = await h.run(
            h.service.exchange({
                token: 'app-token-ok',
                input: { scopes: ['logs.read'] },
                requestId: 'req-app-4',
            })
        )
        expect(explicitOk.scopes).toEqual(['logs.read'])
        await h.close()
    })

    it('maps verification failures, verifier unavailability and validation refusals', async () => {
        const h = await harness({
            config: { RUNTIME_GATEWAY_EXCHANGE_RATE_LIMIT_PER_MINUTE: '100' },
        })
        const badWorkload = await h.run(
            either(
                h.service.exchange({
                    token: 'h.b.s',
                    input: {},
                    requestId: 'req-bad-workload',
                })
            )
        )
        expect(badWorkload._tag).toBe('Left')
        if (badWorkload._tag === 'Left') {
            expect(badWorkload.left).toMatchObject({
                status: 401,
                code: 'UNAUTHENTICATED',
                reason: 'gateway_auth_failed',
            })
            expect(badWorkload.left.details.cause).toBe(
                'WORKLOAD_TOKEN_SIGNATURE_INVALID'
            )
            expect(badWorkload.left.message).not.toContain('h.b.s')
        }

        const badApp = await h.run(
            either(
                h.service.exchange({
                    token: 'app-token-bad',
                    input: {},
                    requestId: 'req-bad-app',
                })
            )
        )
        expect(badApp._tag).toBe('Left')
        if (badApp._tag === 'Left') {
            expect(badApp.left).toMatchObject({
                status: 401,
                reason: 'gateway_auth_failed',
            })
            expect(badApp.left.details.cause).toBe('unknown')
        }

        const down = await h.run(
            either(
                h.service.exchange({
                    token: 'app-token-down',
                    input: {},
                    requestId: 'req-down',
                })
            )
        )
        expect(down._tag).toBe('Left')
        if (down._tag === 'Left') {
            expect(down.left).toMatchObject({
                status: 503,
                reason: 'gateway_app_instance_verifier_unavailable',
                dependency: 'runtime-domain',
                manualPath: 'configure runtime origin',
            })
        }

        const scopeDenied = await h.run(
            either(
                h.service.exchange({
                    token: 'header.payload.signature',
                    input: { scopes: ['secrets.read'] },
                    requestId: 'req-scope',
                })
            )
        )
        expect(scopeDenied._tag).toBe('Left')
        if (scopeDenied._tag === 'Left') {
            expect(scopeDenied.left).toMatchObject({
                status: 403,
                reason: 'gateway_scope_denied',
            })
        }

        const wrongAudience = await h.run(
            either(
                h.service.exchange({
                    token: 'header.payload.signature',
                    input: { audience: 'other' },
                    requestId: 'req-aud',
                })
            )
        )
        expect(wrongAudience._tag).toBe('Left')
        if (wrongAudience._tag === 'Left') {
            expect(wrongAudience.left).toMatchObject({
                status: 412,
                reason: 'gateway_audience_mismatch',
            })
        }

        const badTtl = await h.run(
            either(
                h.service.exchange({
                    token: 'header.payload.signature',
                    input: { ttlSeconds: 59 },
                    requestId: 'req-ttl',
                })
            )
        )
        expect(badTtl._tag).toBe('Left')
        if (badTtl._tag === 'Left') {
            expect(badTtl.left).toMatchObject({
                status: 400,
                reason: 'invalid_argument',
            })
        }

        const sessionTokenExchange = await h.run(
            either(
                h.service.exchange({
                    token: 'dgs_not-exchangeable',
                    input: {},
                    requestId: 'req-dgs',
                })
            )
        )
        expect(sessionTokenExchange._tag).toBe('Left')

        const events = await h.auditEvents()
        expect(events.length).toBeGreaterThanOrEqual(7)
        expect(events.some((e) => e.decision === 'denied')).toBe(true)
        expect(events.some((e) => e.decision === 'error')).toBe(true)
        expect(JSON.stringify(events)).not.toContain('app-token-bad')
        expect(JSON.stringify(events)).not.toContain('h.b.s')
        await h.close()
    })

    it('replays nonces, enforces exchange rate limits and resets windows', async () => {
        const h = await harness({
            config: { RUNTIME_GATEWAY_EXCHANGE_RATE_LIMIT_PER_MINUTE: '2' },
            now: 1_700_000_000_000,
        })
        const input: RuntimeGatewayTokenExchangeInput = { nonce: 'n-1' }
        const first = await h.run(
            h.service.exchange({
                token: 'header.payload.signature',
                input,
                requestId: 'req-1',
            })
        )
        expect(first.token).toMatch(/^dgs_/)

        const replay = await h.run(
            either(
                h.service.exchange({
                    token: 'header.payload.signature',
                    input,
                    requestId: 'req-replay',
                })
            )
        )
        expect(replay._tag).toBe('Left')
        if (replay._tag === 'Left') {
            expect(replay.left).toMatchObject({
                status: 409,
                reason: 'gateway_nonce_replayed',
            })
        }

        // Duplicate nonce consumed the rate slot before validation; the next
        // request with a new nonce exhausts the limit of 2.
        const limited = await h.run(
            either(
                h.service.exchange({
                    token: 'header.payload.signature',
                    input: { nonce: 'n-2' },
                    requestId: 'req-limited',
                })
            )
        )
        expect(limited._tag).toBe('Left')
        if (limited._tag === 'Left') {
            expect(limited.left).toMatchObject({
                status: 429,
                reason: 'rate_limit_exceeded',
            })
            expect(limited.left.retryAfterMs).toBeGreaterThan(0)
        }

        h.setNow(1_700_000_060_000)
        const nextWindow = await h.run(
            h.service.exchange({
                token: 'header.payload.signature',
                input: { nonce: 'n-3' },
                requestId: 'req-next',
            })
        )
        expect(nextWindow.token).toMatch(/^dgs_/)
        await h.close()
    })
})

describe('RuntimeGatewayService session and revoke', () => {
    it('rejects invalid, expired and revoked session tokens', async () => {
        const h = await harness({
            config: { RUNTIME_GATEWAY_SESSION_TTL_SECONDS: '60' },
        })
        const invalid = await h.run(
            either(h.service.sessionFromToken('dgs_invalid'))
        )
        expect(invalid._tag).toBe('Left')
        if (invalid._tag === 'Left') {
            expect(invalid.left).toMatchObject({
                status: 401,
                reason: 'gateway_session_invalid',
            })
        }
        const notDgs = await h.run(either(h.service.sessionFromToken('opaque')))
        expect(notDgs._tag).toBe('Left')

        const exchanged = await h.run(
            h.service.exchange({
                token: 'header.payload.signature',
                input: { ttlSeconds: 60 },
                requestId: 'req-exp',
            })
        )
        const context = await h.run(h.service.sessionFromToken(exchanged.token))
        const revoked = await h.run(
            h.service.revoke(
                { sessionId: exchanged.sessionId },
                context,
                'req-revoke'
            )
        )
        expect(revoked).toMatchObject({
            revoked: 1,
            sessionIds: [exchanged.sessionId],
        })
        expect(revoked.revokedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
        const afterRevoke = await h.run(
            either(h.service.sessionFromToken(exchanged.token))
        )
        expect(afterRevoke._tag).toBe('Left')
        if (afterRevoke._tag === 'Left') {
            expect(afterRevoke.left).toMatchObject({
                status: 401,
                reason: 'gateway_session_revoked',
            })
        }

        const second = await h.run(
            h.service.exchange({
                token: 'header.payload.signature',
                input: { ttlSeconds: 60 },
                requestId: 'req-exp-2',
            })
        )
        h.setNow(1_700_000_000_000 + 61_000)
        const expired = await h.run(
            either(h.service.sessionFromToken(second.token))
        )
        expect(expired._tag).toBe('Left')
        if (expired._tag === 'Left') {
            expect(expired.left).toMatchObject({
                status: 401,
                reason: 'gateway_session_expired',
            })
        }
        const expiredView = await h.run(
            either(h.service.currentSession(second.sessionId))
        )
        expect(expiredView._tag).toBe('Left')
        await h.close()
    })

    it('revokes own sessions by id/jti/all, refuses foreign sessions with 404 and audits', async () => {
        const h = await harness()
        const a1 = await h.run(
            h.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-a1',
            })
        )
        const a2 = await h.run(
            h.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-a2',
            })
        )
        const b1 = await h.run(
            h.service.exchange({
                token: 'app-token-ok',
                input: {},
                requestId: 'req-b1',
            })
        )
        const ctxA1 = await h.run(h.service.sessionFromToken(a1.token))

        const foreign = await h.run(
            either(
                h.service.revoke({ sessionId: b1.sessionId }, ctxA1, 'req-f')
            )
        )
        expect(foreign._tag).toBe('Left')
        if (foreign._tag === 'Left') {
            expect(foreign.left).toMatchObject({
                status: 404,
                reason: 'gateway_session_not_found',
            })
        }
        expect(
            (await h.run(h.store.findSessionById(b1.sessionId)))?.revokedAt
        ).toBeNull()

        const unknown = await h.run(
            either(
                h.service.revoke(
                    { sessionId: '00000000-0000-4000-8000-000000000099' },
                    ctxA1,
                    'req-u'
                )
            )
        )
        expect(unknown._tag).toBe('Left')
        const empty = await h.run(
            either(h.service.revoke({}, ctxA1, 'req-empty'))
        )
        expect(empty._tag).toBe('Left')
        if (empty._tag === 'Left') {
            expect(empty.left).toMatchObject({ status: 400 })
        }

        const byJti = await h.run(
            h.service.revoke({ jti: a2.jti }, ctxA1, 'req-jti')
        )
        expect(byJti).toMatchObject({ revoked: 1, sessionIds: [a2.sessionId] })

        const all = await h.run(
            h.service.revoke({ all: true }, ctxA1, 'req-all')
        )
        expect(all.revoked).toBe(1)
        expect(all.sessionIds).toEqual([a1.sessionId])
        const afterAll = await h.run(
            either(h.service.sessionFromToken(a1.token))
        )
        expect(afterAll._tag).toBe('Left')
        const bStillValid = await h.run(h.service.sessionFromToken(b1.token))
        expect(bStillValid.session.sessionId).toBe(b1.sessionId)

        const missingView = await h.run(
            either(h.service.currentSession('missing-id'))
        )
        expect(missingView._tag).toBe('Left')
        if (missingView._tag === 'Left') {
            expect(missingView.left).toMatchObject({ status: 404 })
        }

        const events = await h.auditEvents()
        expect(
            events.some(
                (e) =>
                    e.action === 'gateway.revoke' &&
                    e.decision === 'allowed' &&
                    e.status === 200
            )
        ).toBe(true)
        expect(
            events.some(
                (e) =>
                    e.action === 'gateway.revoke' &&
                    e.decision === 'denied' &&
                    e.errorCode === 'gateway_session_not_found'
            )
        ).toBe(true)
        await h.close()
    })

    it('maps store failures to typed 503 gateway_store_unavailable', async () => {
        const h = await harness()
        const exchanged = await h.run(
            h.service.exchange({
                token: 'header.payload.signature',
                input: {},
                requestId: 'req-ok',
            })
        )
        await h.run(h.store.close())
        const failed = await h.run(
            either(h.service.sessionFromToken(exchanged.token))
        )
        expect(failed._tag).toBe('Left')
        if (failed._tag === 'Left') {
            expect(failed.left).toMatchObject({
                status: 503,
                reason: 'gateway_store_unavailable',
            })
        }
        await h.run(h.governance.close())
    })
})
