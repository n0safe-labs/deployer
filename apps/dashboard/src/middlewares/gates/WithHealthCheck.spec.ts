import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const captured = vi.hoisted(() => ({
    entries: [] as Array<{
        level: string
        message: string
        args: unknown[]
    }>,
}))

vi.mock('@/lib/system/logger', () => {
    const make = (level: string) => (message: string, ...args: unknown[]) => {
        captured.entries.push({ level, message, args })
    }
    const log = {
        debug: make('debug'),
        info: make('info'),
        warn: make('warn'),
        error: make('error'),
        child: () => log,
        scope: () => log,
    }
    return { createLogger: () => log, logger: log }
})

import { NextRequest, NextResponse } from 'next/server'

import {
    createWithHealthCheck,
    decideHealthGate,
    HEALTH_MAX_ATTEMPTS,
    HEALTH_PROBE_TIMEOUT_MS,
    HEALTH_RETRY_DELAY_MS,
    probePlatformHealth,
    type HealthProbeFn,
    type HealthProbeResult,
} from './WithHealthCheck'

function logJson(): string {
    return JSON.stringify(captured.entries)
}

function entriesNamed(message: string, level?: string) {
    return captured.entries.filter(
        (entry) =>
            entry.message === message &&
            (level === undefined || entry.level === level)
    )
}

describe('decideHealthGate', () => {
    it('redirects on unreachable or failed probes for protected paths', () => {
        const p = '/settings'
        expect(
            decideHealthGate({
                pathname: p,
                probe: { kind: 'ok', state: 'unreachable' },
            })
        ).toBe('unavailable')
        expect(
            decideHealthGate({
                pathname: p,
                probe: { kind: 'error' },
            })
        ).toBe('unavailable')
        expect(
            decideHealthGate({
                pathname: p,
                probe: { kind: 'error', errorName: 'TypeError' },
            })
        ).toBe('unavailable')
        expect(
            decideHealthGate({
                pathname: p,
                probe: { kind: 'ok', state: 'degraded' },
            })
        ).toBe('allow')
        expect(
            decideHealthGate({
                pathname: p,
                probe: { kind: 'ok', state: 'healthy' },
            })
        ).toBe('allow')
        expect(decideHealthGate({ pathname: p, probe: null })).toBe('allow')
    })

    it('allows public paths even on an unreachable or failed probe', () => {
        for (const p of [
            '/signin',
            '/unavailable',
            '/offline',
            '/health',
            '/api/x',
            '/status/acme',
            '/favicon.ico',
            '/_next/static/chunk.js',
        ]) {
            expect(
                decideHealthGate({
                    pathname: p,
                    probe: { kind: 'ok', state: 'unreachable' },
                }),
                p
            ).toBe('allow')
            expect(
                decideHealthGate({
                    pathname: p,
                    probe: { kind: 'error' },
                }),
                p
            ).toBe('allow')
        }
    })
})

describe('probePlatformHealth', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
        vi.unstubAllEnvs()
    })

    it('returns a named error for fetch failures and invalid JSON', async () => {
        vi.stubEnv('API_URL', 'http://bff:3007')
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                throw new TypeError('connect ECONNREFUSED cookie-secret')
            })
        )
        await expect(probePlatformHealth()).resolves.toEqual({
            kind: 'error',
            errorName: 'TypeError',
        })

        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response('not-json', {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    })
            )
        )
        await expect(probePlatformHealth()).resolves.toEqual({
            kind: 'error',
            errorName: 'SyntaxError',
        })
    })
})

describe('WithHealthCheck handler', () => {
    const terminal = async (): Promise<NextResponse> => NextResponse.next()

    beforeEach(() => {
        captured.entries.length = 0
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.unstubAllEnvs()
    })

    function countingProbe(result: HealthProbeResult): {
        probe: HealthProbeFn
        calls: () => number
    } {
        const fn = vi.fn(async (): Promise<HealthProbeResult> => result)
        return { probe: fn, calls: () => fn.mock.calls.length }
    }

    it('redirects protected paths to /unavailable after a bounded retry when the probe fails', async () => {
        for (const result of [
            { kind: 'error', errorName: 'TypeError' },
            { kind: 'ok', state: 'unreachable' },
        ] as HealthProbeResult[]) {
            const { probe, calls } = countingProbe(result)
            const sleep = vi.fn(async () => undefined)
            const handler = createWithHealthCheck({ probe, sleep })(terminal)
            const res = await handler(
                new NextRequest('http://localhost/settings')
            )
            expect(res.status, JSON.stringify(result)).toBe(307)
            expect(
                new URL(res.headers.get('location') ?? '').pathname,
                JSON.stringify(result)
            ).toBe('/unavailable')
            expect(calls()).toBe(HEALTH_MAX_ATTEMPTS)
            expect(sleep).toHaveBeenCalledTimes(HEALTH_MAX_ATTEMPTS - 1)
            expect(sleep).toHaveBeenCalledWith(HEALTH_RETRY_DELAY_MS)
        }
    })

    it('retries once and allows when the second probe succeeds', async () => {
        const probe: HealthProbeFn = vi
            .fn(async (): Promise<HealthProbeResult> => ({
                kind: 'ok',
                state: 'healthy',
            }))
            .mockRejectedValueOnce(new TypeError('connect ECONNREFUSED'))
            .mockResolvedValueOnce({ kind: 'ok', state: 'healthy' })
        const sleep = vi.fn(async () => undefined)
        const handler = createWithHealthCheck({ probe, sleep })(terminal)
        const res = await handler(new NextRequest('http://localhost/fleet'))
        expect(res.status).toBe(200)
        expect(probe).toHaveBeenCalledTimes(2)
        expect(sleep).toHaveBeenCalledTimes(1)
        expect(sleep).toHaveBeenCalledWith(HEALTH_RETRY_DELAY_MS)
    })

    it('allows degraded and healthy probes with a single attempt and no sleep', async () => {
        for (const result of [
            { kind: 'ok', state: 'degraded' },
            { kind: 'ok', state: 'healthy' },
        ] as HealthProbeResult[]) {
            const { probe, calls } = countingProbe(result)
            const sleep = vi.fn(async () => undefined)
            const handler = createWithHealthCheck({ probe, sleep })(terminal)
            const res = await handler(
                new NextRequest('http://localhost/settings')
            )
            expect(res.status, JSON.stringify(result)).toBe(200)
            expect(calls()).toBe(1)
            expect(sleep).not.toHaveBeenCalled()
        }
    })

    it('public paths skip the probe entirely (no deadlock)', async () => {
        const { probe, calls } = countingProbe({
            kind: 'ok',
            state: 'unreachable',
        })
        const handler = createWithHealthCheck({ probe })(terminal)
        for (const p of [
            '/signin',
            '/unavailable',
            '/offline',
            '/health',
            '/status/acme',
            '/api/auth/get-session',
            '/favicon.ico',
            '/_next/static/chunk.js',
        ]) {
            const res = await handler(new NextRequest(`http://localhost${p}`))
            expect(res.status, p).toBe(200)
        }
        expect(calls()).toBe(0)
    })

    it('keeps the worst-case probe budget inside three seconds', () => {
        const worstCase =
            HEALTH_MAX_ATTEMPTS * HEALTH_PROBE_TIMEOUT_MS +
            (HEALTH_MAX_ATTEMPTS - 1) * HEALTH_RETRY_DELAY_MS
        expect(worstCase).toBeLessThanOrEqual(3_000)
    })

    it('logs failure transition once, recovery once, and never request secrets', async () => {
        let healthy = false
        const probe: HealthProbeFn = async () => {
            if (!healthy) throw new TypeError('cookie=cookie-secret')
            return { kind: 'ok', state: 'healthy' }
        }
        const sleep = vi.fn(async () => undefined)
        const handler = createWithHealthCheck({ probe, sleep })(terminal)
        const makeRequest = () =>
            new NextRequest(
                'http://localhost/settings?token=query-secret',
                {
                    headers: {
                        cookie: 'session=cookie-secret',
                        authorization: 'Bearer auth-secret',
                    },
                }
            )

        expect((await handler(makeRequest())).status).toBe(307)
        expect((await handler(makeRequest())).status).toBe(307)

        const warnings = entriesNamed('health gate unavailable', 'warn')
        expect(warnings).toHaveLength(1)
        expect(warnings[0]?.args[0]).toMatchObject({
            pathname: '/settings',
            state: 'error',
            attempts: HEALTH_MAX_ATTEMPTS,
            previousState: null,
            errorName: 'TypeError',
        })

        healthy = true
        expect((await handler(makeRequest())).status).toBe(200)
        const recovered = entriesNamed('health gate recovered', 'info')
        expect(recovered).toHaveLength(1)
        expect(recovered[0]?.args[0]).toMatchObject({
            pathname: '/settings',
            state: 'healthy',
            attempts: 1,
            previousState: 'error',
            errorName: null,
        })

        expect((await handler(makeRequest())).status).toBe(200)
        expect(entriesNamed('health gate recovered', 'info')).toHaveLength(1)
        expect(entriesNamed('health gate unavailable', 'warn')).toHaveLength(1)

        for (const secret of [
            'cookie-secret',
            'auth-secret',
            'query-secret',
        ]) {
            expect(logJson().includes(secret)).toBe(false)
        }
    })

    it('logs one retry attempt at info with error fields and no request secrets', async () => {
        const probe: HealthProbeFn = vi
            .fn(async (): Promise<HealthProbeResult> => ({
                kind: 'ok',
                state: 'healthy',
            }))
            .mockRejectedValueOnce(
                new TypeError('connect ECONNREFUSED cookie-secret')
            )
            .mockResolvedValueOnce({ kind: 'ok', state: 'healthy' })
        const sleep = vi.fn(async () => undefined)
        const handler = createWithHealthCheck({ probe, sleep })(terminal)
        const res = await handler(
            new NextRequest('http://localhost/fleet?token=query-secret', {
                headers: {
                    cookie: 'session=cookie-secret',
                    authorization: 'Bearer auth-secret',
                },
            })
        )
        expect(res.status).toBe(200)
        const retries = entriesNamed('health probe retry', 'info')
        expect(retries).toHaveLength(1)
        expect(retries[0]?.args[0]).toMatchObject({
            pathname: '/fleet',
            attempt: 1,
            state: 'error',
            errorName: 'TypeError',
            retryDelayMs: HEALTH_RETRY_DELAY_MS,
        })
        expect(entriesNamed('health gate unavailable', 'warn')).toHaveLength(0)
        const serialized = logJson()
        for (const secret of [
            'query-secret',
            'cookie-secret',
            'auth-secret',
        ]) {
            expect(serialized.includes(secret)).toBe(false)
        }
    })

    it('logs healthy/degraded transitions once, not every request', async () => {
        const states = ['healthy', 'degraded', 'degraded', 'healthy']
        let index = 0
        const probe: HealthProbeFn = async () => ({
            kind: 'ok',
            state: states[Math.min(index++, states.length - 1)] ?? 'healthy',
        })
        const handler = createWithHealthCheck({
            probe,
            sleep: async () => undefined,
        })(terminal)
        for (let i = 0; i < states.length; i += 1) {
            const res = await handler(
                new NextRequest('http://localhost/fleet')
            )
            expect(res.status).toBe(200)
        }
        const changed = entriesNamed('health gate state changed', 'info')
        expect(changed).toHaveLength(2)
        expect(changed[0]?.args[0]).toMatchObject({
            pathname: '/fleet',
            state: 'degraded',
            previousState: 'healthy',
            attempts: 1,
        })
        expect(changed[1]?.args[0]).toMatchObject({
            pathname: '/fleet',
            state: 'healthy',
            previousState: 'degraded',
            attempts: 1,
        })
    })

    it('logs default-probe retries and failures without the error message or request secrets', async () => {
        vi.stubEnv('API_URL', 'http://bff:3007')
        const fetchMock = vi.fn(async () => {
            throw new TypeError('connect ECONNREFUSED cookie-secret')
        })
        vi.stubGlobal('fetch', fetchMock)
        const sleep = vi.fn(async () => undefined)
        const handler = createWithHealthCheck({ sleep })(terminal)
        const res = await handler(
            new NextRequest('http://localhost/fleet?token=query-secret', {
                headers: {
                    cookie: 'session=cookie-secret',
                    authorization: 'Bearer auth-secret',
                },
            })
        )

        expect(res.status).toBe(307)
        expect(fetchMock).toHaveBeenCalledTimes(HEALTH_MAX_ATTEMPTS)
        const retries = entriesNamed('health probe retry', 'info')
        expect(retries).toHaveLength(1)
        expect(retries[0]?.args[0]).toMatchObject({
            pathname: '/fleet',
            attempt: 1,
            state: 'error',
            errorName: 'TypeError',
            retryDelayMs: HEALTH_RETRY_DELAY_MS,
        })
        const warnings = entriesNamed('health gate unavailable', 'warn')
        expect(warnings).toHaveLength(1)
        expect(warnings[0]?.args[0]).toMatchObject({
            pathname: '/fleet',
            state: 'error',
            attempts: HEALTH_MAX_ATTEMPTS,
            errorName: 'TypeError',
        })
        const serialized = logJson()
        for (const secret of [
            'cookie-secret',
            'auth-secret',
            'query-secret',
            'ECONNREFUSED',
        ]) {
            expect(serialized.includes(secret)).toBe(false)
        }
    })
})
