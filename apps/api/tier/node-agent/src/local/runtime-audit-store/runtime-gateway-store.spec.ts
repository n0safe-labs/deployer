import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import { openSqlite } from '../sqlite'

import {
    RuntimeGatewayStore,
    RuntimeGatewayStoreError,
    openRuntimeGatewayStore,
    type RuntimeGatewaySessionInput,
} from './runtime-gateway-store'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-gateway-store-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const hash = (value: string) =>
    createHash('sha256').update(value, 'utf8').digest('hex')

const sessionInput = (
    overrides: Partial<RuntimeGatewaySessionInput> = {}
): RuntimeGatewaySessionInput => ({
    sessionId: 'session-1',
    jti: 'jti-1',
    tokenHash: hash('dgs_secret-token-one'),
    principalKind: 'workload',
    workloadId: 'wl-1',
    serviceId: 'svc-api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: 'org-1',
    nodeId: 'node-1',
    audience: 'runtime-gateway',
    scopes: ['identity', 'logs.read'],
    issuedAt: 1_000,
    expiresAt: 61_000,
    createdAt: 1_000,
    ...overrides,
})

describe('runtime gateway store', () => {
    it('creates, finds, lists and revokes sessions by hash/id without storing raw tokens', async () => {
        const dir = freshDir()
        const store = await openRuntimeGatewayStore(dir)
        const created = await run(
            store.createSession(
                sessionInput({
                    tokenHash: hash('dgs_super-secret-token-value'),
                })
            )
        )
        expect(created).toMatchObject({
            sessionId: 'session-1',
            jti: 'jti-1',
            principalKind: 'workload',
            workloadId: 'wl-1',
            serviceId: 'svc-api',
            deploymentId: 'dep-1',
            projectId: 'proj-1',
            environment: 'production',
            organizationId: 'org-1',
            nodeId: 'node-1',
            audience: 'runtime-gateway',
            scopes: ['identity', 'logs.read'],
            issuedAt: 1_000,
            expiresAt: 61_000,
            revokedAt: null,
            createdAt: 1_000,
        })
        const byHash = await run(
            store.findSessionByTokenHash(hash('dgs_super-secret-token-value'))
        )
        expect(byHash?.sessionId).toBe('session-1')
        const byId = await run(store.findSessionById('session-1'))
        expect(byId?.tokenHash).toBe(hash('dgs_super-secret-token-value'))
        expect(await run(store.findSessionById('missing'))).toBeNull()
        expect(
            await run(store.findSessionByTokenHash(hash('dgs_unknown')))
        ).toBeNull()

        const listed = await run(
            store.listSessionsForPrincipal({
                principalKind: 'workload',
                principalId: 'wl-1',
            })
        )
        expect(listed.map((s) => s.sessionId)).toEqual(['session-1'])

        expect(await run(store.revokeSession('session-1', 5_000))).toBe(true)
        expect(await run(store.revokeSession('session-1', 6_000))).toBe(false)
        const revoked = await run(store.findSessionById('session-1'))
        expect(revoked?.revokedAt).toBe(5_000)

        await run(store.close())

        // Reopening keeps rows and migrations stay idempotent.
        const reopened = await openRuntimeGatewayStore(dir)
        const persisted = await run(reopened.findSessionById('session-1'))
        expect(persisted?.revokedAt).toBe(5_000)
        await run(reopened.close())

        const raw = readFileSync(join(dir, 'runtime-gateway.db')).toString(
            'latin1'
        )
        expect(raw).not.toContain('dgs_super-secret-token-value')

        const handle = await openSqlite(join(dir, 'runtime-gateway.db'))
        const version = handle.prepare('PRAGMA user_version').get() as {
            user_version: number
        }
        expect(version.user_version).toBe(1)
        handle.close()
    })

    it('accepts a database path in the live class and fails after close', async () => {
        const dir = freshDir()
        const store = new RuntimeGatewayStore.live(
            join(dir, 'nested', 'runtime-gateway.db')
        )
        const created = await run(
            store.createSession(sessionInput({ sessionId: 'lazy-1' }))
        )
        expect(created.sessionId).toBe('lazy-1')
        expect((await run(store.findSessionById('lazy-1')))?.sessionId).toBe(
            'lazy-1'
        )
        await run(store.close())
        const error = await run(
            store.findSessionById('lazy-1').pipe(Effect.flip)
        )
        expect(error).toBeInstanceOf(RuntimeGatewayStoreError)
        expect(error.operation).toBe('closed')
        expect(JSON.stringify(error)).not.toContain('dgs_')
    })

    it('stores app-instance sessions and revokes only the matching principal', async () => {
        const store = await openRuntimeGatewayStore(freshDir())
        await run(
            store.createSession(
                sessionInput({
                    sessionId: 'a1',
                    jti: 'jti-a1',
                    tokenHash: hash('token-a1'),
                    principalKind: 'app_instance',
                    workloadId: null,
                    serviceId: null,
                    deploymentId: null,
                    projectId: null,
                    environment: null,
                    organizationId: null,
                    appInstanceId: 'app-1',
                    appInstanceLabel: 'external-app',
                    scopes: [],
                })
            )
        )
        await run(
            store.createSession(
                sessionInput({
                    sessionId: 'a2',
                    jti: 'jti-a2',
                    tokenHash: hash('token-a2'),
                    principalKind: 'app_instance',
                    workloadId: null,
                    serviceId: null,
                    deploymentId: null,
                    projectId: null,
                    environment: null,
                    organizationId: null,
                    appInstanceId: 'app-1',
                    appInstanceLabel: 'external-app',
                    scopes: ['gateway.read'],
                })
            )
        )
        await run(
            store.createSession(
                sessionInput({
                    sessionId: 'a3',
                    jti: 'jti-a3',
                    tokenHash: hash('token-a3'),
                    principalKind: 'app_instance',
                    workloadId: null,
                    serviceId: null,
                    deploymentId: null,
                    projectId: null,
                    environment: null,
                    organizationId: null,
                    appInstanceId: 'app-2',
                    appInstanceLabel: 'other-app',
                    scopes: [],
                })
            )
        )

        const own = await run(
            store.listSessionsForPrincipal({
                principalKind: 'app_instance',
                principalId: 'app-1',
            })
        )
        expect(own.map((s) => s.sessionId).sort()).toEqual(['a1', 'a2'])
        expect(own.find((s) => s.sessionId === 'a1')?.scopes).toEqual([])

        const revoked = await run(
            store.revokeSessionsForPrincipal({
                principalKind: 'app_instance',
                principalId: 'app-1',
                now: 7_000,
            })
        )
        expect(revoked).toBe(2)
        expect((await run(store.findSessionById('a3')))?.revokedAt).toBeNull()
        await run(store.close())
    })

    it('records nonces atomically and allows reuse after expiry only', async () => {
        const store = await openRuntimeGatewayStore(freshDir())
        const nonceHash = hash('nonce-1')
        expect(
            await run(
                store.recordNonce({
                    principalKey: 'workload:wl-1:dep-1',
                    nonceHash,
                    expiresAt: 10_000,
                    now: 1_000,
                })
            )
        ).toBe('recorded')
        expect(
            await run(
                store.recordNonce({
                    principalKey: 'workload:wl-1:dep-1',
                    nonceHash,
                    expiresAt: 10_000,
                    now: 2_000,
                })
            )
        ).toBe('replayed')
        expect(
            await run(
                store.recordNonce({
                    principalKey: 'workload:wl-2:dep-2',
                    nonceHash,
                    expiresAt: 10_000,
                    now: 2_000,
                })
            )
        ).toBe('recorded')
        expect(
            await run(
                store.recordNonce({
                    principalKey: 'workload:wl-1:dep-1',
                    nonceHash,
                    expiresAt: 20_000,
                    now: 11_000,
                })
            )
        ).toBe('recorded')
        await run(store.close())
    })

    it('enforces exchange rate windows and reports retryAfterMs', async () => {
        const store = await openRuntimeGatewayStore(freshDir())
        const input = {
            principalKey: 'workload:wl-1:dep-1',
            windowMs: 60_000,
            max: 2,
            now: 1_000,
        }
        expect(await run(store.acquireExchangeRate(input))).toEqual({
            allowed: true,
            retryAfterMs: 0,
            remaining: 1,
        })
        expect(
            await run(store.acquireExchangeRate({ ...input, now: 2_000 }))
        ).toEqual({
            allowed: true,
            retryAfterMs: 0,
            remaining: 0,
        })
        expect(
            await run(store.acquireExchangeRate({ ...input, now: 3_000 }))
        ).toEqual({
            allowed: false,
            retryAfterMs: 57_000,
            remaining: 0,
        })
        // Another principal has its own window.
        expect(
            await run(
                store.acquireExchangeRate({
                    ...input,
                    principalKey: 'app_instance:app-1',
                })
            )
        ).toEqual({ allowed: true, retryAfterMs: 0, remaining: 1 })
        // Next window resets.
        expect(
            await run(store.acquireExchangeRate({ ...input, now: 60_000 }))
        ).toEqual({ allowed: true, retryAfterMs: 0, remaining: 1 })
        await run(store.close())
    })

    it('prunes expired sessions, nonces and old rate windows', async () => {
        const store = await openRuntimeGatewayStore(freshDir())
        await run(
            store.createSession(
                sessionInput({
                    sessionId: 'expired',
                    jti: 'jti-exp',
                    tokenHash: hash('expired-token'),
                    issuedAt: 1_000,
                    expiresAt: 5_000,
                    createdAt: 1_000,
                })
            )
        )
        await run(
            store.createSession(
                sessionInput({
                    sessionId: 'active',
                    jti: 'jti-act',
                    tokenHash: hash('active-token'),
                    issuedAt: 1_000,
                    expiresAt: 120_000_000,
                    createdAt: 1_000,
                })
            )
        )
        await run(
            store.recordNonce({
                principalKey: 'p',
                nonceHash: hash('n-exp'),
                expiresAt: 5_000,
                now: 1_000,
            })
        )
        await run(
            store.recordNonce({
                principalKey: 'p',
                nonceHash: hash('n-active'),
                expiresAt: 120_000_000,
                now: 1_000,
            })
        )
        await run(
            store.acquireExchangeRate({
                principalKey: 'p',
                windowMs: 1_000,
                max: 5,
                now: 1_000,
            })
        )
        const pruned = await run(store.prune(90_000_000))
        expect(pruned.sessions).toBe(1)
        expect(pruned.nonces).toBe(1)
        expect(pruned.rateWindows).toBe(1)
        expect(await run(store.findSessionById('expired'))).toBeNull()
        expect(await run(store.findSessionById('active'))).not.toBeNull()
        await expect(run(store.ping())).resolves.toBeUndefined()
        await run(store.close())
    })
})
