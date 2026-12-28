import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { API_PROXY_TIMEOUT_MS } from '@/lib/api/api-proxy'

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

import {
    GET,
    POST,
    resetProxyLogState,
} from './route'

const LOGGER_SECRETS = [
    'query-secret',
    'cookie-secret',
    'auth-secret',
    'header-secret',
]

function context(path: string[]) {
    return { params: Promise.resolve({ path }) }
}

function connectionRefused(): Error {
    return Object.assign(
        new Error('connect ECONNREFUSED 172.18.0.8:3007'),
        { code: 'ECONNREFUSED' }
    )
}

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

describe('api catch-all route', () => {
    beforeEach(() => {
        captured.entries.length = 0
        resetProxyLogState()
        vi.stubEnv('API_URL', 'http://bff:3007')
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.unstubAllEnvs()
        vi.useRealTimers()
        resetProxyLogState()
    })

    it('passes through, preserves caller x-request-id and logs one access line', async () => {
        const upstream = Response.json(
            { ok: true },
            {
                status: 200,
                headers: {
                    'content-type': 'application/json',
                    'cache-control': 'no-store',
                    'x-request-id': 'upstream-id',
                },
            }
        )
        upstream.headers.append(
            'set-cookie',
            'session=abc; Path=/; HttpOnly'
        )
        const fetchMock = vi.fn(async () => upstream)
        vi.stubGlobal('fetch', fetchMock)

        const request = new Request(
            'http://localhost/api/fleet/nodes?token=query-secret',
            {
                method: 'GET',
                headers: {
                    cookie: 'session=cookie-secret',
                    authorization: 'Bearer auth-secret',
                    'x-custom': 'header-secret',
                    'x-request-id': '  caller-id  ',
                },
            }
        )

        const res = await GET(request, context(['fleet', 'nodes']))

        expect(res.status).toBe(200)
        expect(res.headers.get('x-request-id')).toBe('caller-id')
        expect(res.headers.getSetCookie()).toEqual([
            'session=abc; Path=/; HttpOnly',
        ])
        await expect(res.json()).resolves.toEqual({ ok: true })

        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [url, init] = fetchMock.mock.calls[0] as unknown as [
            URL,
            RequestInit & { headers: Headers },
        ]
        expect(url.href).toBe(
            'http://bff:3007/fleet/nodes?token=query-secret'
        )
        expect(init.headers.get('x-request-id')).toBe('caller-id')
        expect(init.headers.get('cookie')).toBe('session=cookie-secret')

        const access = entriesNamed('api proxy access', 'info')
        expect(access).toHaveLength(1)
        expect(access[0]?.args[0]).toMatchObject({
            method: 'GET',
            pathname: '/api/fleet/nodes',
            status: 200,
            upstreamStatus: 200,
            correlationId: 'caller-id',
            durationMs: expect.any(Number),
        })
        for (const secret of LOGGER_SECRETS) {
            expect(logJson().includes(secret)).toBe(false)
        }
        expect(logJson()).not.toContain('token=')
    })

    it('mints x-request-id when the caller sent none and propagates it both ways', async () => {
        const fetchMock = vi.fn(async () => Response.json({ ok: true }))
        vi.stubGlobal('fetch', fetchMock)

        const res = await GET(
            new Request('http://localhost/api/health'),
            context(['health'])
        )

        const id = res.headers.get('x-request-id')
        expect(id).toEqual(expect.any(String))
        expect(id?.length).toBeGreaterThan(0)

        const [, init] = fetchMock.mock.calls[0] as unknown as [
            URL,
            { headers: Headers },
        ]
        expect(init.headers.get('x-request-id')).toBe(id)
        expect(entriesNamed('api proxy access')[0]?.args[0]).toMatchObject({
            correlationId: id,
        })
    })

    it('returns structured 502 JSON with correlation header when fetch fails', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                throw connectionRefused()
            })
        )
        const request = new Request(
            'http://localhost/api/releases/approvals?token=query-secret',
            {
                method: 'GET',
                headers: {
                    cookie: 'session=cookie-secret',
                    authorization: 'Bearer auth-secret',
                    'x-request-id': 'fail-corr',
                },
            }
        )

        const res = await GET(request, context(['releases', 'approvals']))

        expect(res.status).toBe(502)
        expect(res.headers.get('cache-control')).toBe('no-store')
        expect(res.headers.get('x-request-id')).toBe('fail-corr')
        await expect(res.json()).resolves.toEqual({
            code: 'BAD_GATEWAY',
            message: 'The API could not be reached.',
            correlationId: 'fail-corr',
        })

        const failure = entriesNamed('api proxy failure', 'error')
        expect(failure).toHaveLength(1)
        expect(failure[0]?.args[0]).toMatchObject({
            method: 'GET',
            pathname: '/api/releases/approvals',
            status: 502,
            upstreamStatus: null,
            correlationId: 'fail-corr',
            errorName: 'Error',
            errorCode: 'ECONNREFUSED',
            durationMs: expect.any(Number),
        })
        const access = entriesNamed('api proxy access', 'info')
        expect(access).toHaveLength(1)
        expect(access[0]?.args[0]).toMatchObject({
            status: 502,
            errorName: 'Error',
            errorCode: 'ECONNREFUSED',
        })
        for (const secret of LOGGER_SECRETS) {
            expect(logJson().includes(secret)).toBe(false)
        }
        expect(logJson()).not.toContain('172.18.0.8')
        expect(logJson()).not.toContain('stack')
    })

    it('returns structured 504 JSON when the upstream times out', async () => {
        vi.useFakeTimers()
        const fetchMock = vi.fn(
            (_url: unknown, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        reject(
                            new DOMException(
                                'The operation was aborted.',
                                'AbortError'
                            )
                        )
                    })
                })
        )
        vi.stubGlobal('fetch', fetchMock)

        const pending = GET(
            new Request('http://localhost/api/slow', {
                headers: { 'x-request-id': 'timeout-corr' },
            }),
            context(['slow'])
        )
        await vi.advanceTimersByTimeAsync(API_PROXY_TIMEOUT_MS)
        const res = await pending

        expect(res.status).toBe(504)
        expect(res.headers.get('x-request-id')).toBe('timeout-corr')
        expect(res.headers.get('cache-control')).toBe('no-store')
        await expect(res.json()).resolves.toEqual({
            code: 'GATEWAY_TIMEOUT',
            message: 'The API did not answer in time.',
            correlationId: 'timeout-corr',
        })
        expect(entriesNamed('api proxy failure', 'error')[0]?.args[0]).toMatchObject({
            status: 504,
            correlationId: 'timeout-corr',
            errorName: 'AbortError',
            errorCode: undefined,
        })
    })

    it('logs recovery once after a failure followed by successful responses', async () => {
        const fetchMock = vi
            .fn()
            .mockRejectedValueOnce(connectionRefused())
            .mockImplementation(async () => new Response('ok'))
        vi.stubGlobal('fetch', fetchMock)

        const makeRequest = () =>
            new Request('http://localhost/api/fleet', {
                headers: { 'x-request-id': 'recover-corr' },
            })

        const failed = await GET(makeRequest(), context(['fleet']))
        expect(failed.status).toBe(502)
        expect(entriesNamed('api proxy recovered')).toHaveLength(0)

        const recovered = await GET(makeRequest(), context(['fleet']))
        expect(recovered.status).toBe(200)
        const recoveryLogs = entriesNamed('api proxy recovered', 'info')
        expect(recoveryLogs).toHaveLength(1)
        expect(recoveryLogs[0]?.args[0]).toMatchObject({
            method: 'GET',
            pathname: '/api/fleet',
            status: 200,
            upstreamStatus: 200,
            correlationId: 'recover-corr',
            recoveredAfterFailures: 1,
        })

        const steady = await GET(makeRequest(), context(['fleet']))
        expect(steady.status).toBe(200)
        expect(entriesNamed('api proxy recovered', 'info')).toHaveLength(1)
        expect(entriesNamed('api proxy access', 'info')).toHaveLength(3)
    })

    it('returns structured 502 when API_URL is missing and logs the failure', async () => {
        vi.stubEnv('API_URL', '   ')
        const res = await POST(
            new Request('http://localhost/api/x', {
                method: 'POST',
                body: '{}',
            }),
            context(['x'])
        )
        expect(res.status).toBe(502)
        await expect(res.json()).resolves.toMatchObject({
            code: 'BAD_GATEWAY',
        })
        expect(entriesNamed('api proxy failure', 'error')[0]?.args[0]).toMatchObject({
            method: 'POST',
            pathname: '/api/x',
            status: 502,
            errorName: 'MissingApiUrl',
        })
    })

    it('returns structured 502 and logs the failure when the upstream URL is invalid', async () => {
        vi.stubEnv('API_URL', 'http://[invalid')
        const fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)
        const request = new Request(
            'http://localhost/api/fleet/nodes?token=query-secret',
            {
                method: 'GET',
                headers: {
                    cookie: 'session=cookie-secret',
                    authorization: 'Bearer auth-secret',
                    'x-request-id': 'invalid-url-corr',
                },
            }
        )

        const res = await GET(request, context(['fleet', 'nodes']))

        expect(res.status).toBe(502)
        expect(res.headers.get('cache-control')).toBe('no-store')
        expect(res.headers.get('x-request-id')).toBe('invalid-url-corr')
        await expect(res.json()).resolves.toEqual({
            code: 'BAD_GATEWAY',
            message: 'The API could not be reached.',
            correlationId: 'invalid-url-corr',
        })
        expect(fetchMock).not.toHaveBeenCalled()
        expect(entriesNamed('api proxy failure', 'error')[0]?.args[0]).toMatchObject({
            method: 'GET',
            pathname: '/api/fleet/nodes',
            status: 502,
            correlationId: 'invalid-url-corr',
            upstreamStatus: null,
            errorName: 'TypeError',
        })
        for (const secret of LOGGER_SECRETS) {
            expect(logJson().includes(secret)).toBe(false)
        }
        expect(logJson()).not.toContain('token=')
    })
})

describe('dashboard next.config rewrites', () => {
    afterEach(() => {
        vi.unstubAllEnvs()
        vi.resetModules()
    })

    it('does not define an /api/:path* rewrite that bypasses the route handler', async () => {
        vi.stubEnv('API_URL', 'http://bff:3007')
        vi.resetModules()
        const nextConfig = await import('../../../../next.config')
        const config = await nextConfig.default()
        expect(config.rewrites).toBeUndefined()
    })
})
