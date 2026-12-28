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

import { NextRequest } from 'next/server'

import { LOCALE_COOKIE } from '@/i18n/core/locales'
import { POST } from './route'

function localeRequest(
    fields: Record<string, string>,
    headers: Record<string, string> = {}
): NextRequest {
    const body = new FormData()
    for (const [key, value] of Object.entries(fields)) {
        body.set(key, value)
    }
    return new NextRequest('http://localhost/api/locale', {
        method: 'POST',
        body,
        headers,
    })
}

function entriesNamed(message: string, level?: string) {
    return captured.entries.filter(
        (entry) =>
            entry.message === message &&
            (level === undefined || entry.level === level)
    )
}

describe('locale route', () => {
    beforeEach(() => {
        captured.entries.length = 0
        vi.stubEnv('API_URL', 'http://bff:3007')
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.unstubAllEnvs()
    })

    it('forwards the preference and keeps the 303 form redirect flow', async () => {
        const fetchMock = vi.fn(
            async () => new Response(null, { status: 204 })
        )
        vi.stubGlobal('fetch', fetchMock)

        const res = await POST(
            localeRequest(
                { locale: 'en', returnTo: '/fleet' },
                {
                    cookie: 'session=cookie-secret',
                    'x-request-id': 'locale-corr',
                }
            )
        )

        expect(res.status).toBe(303)
        expect(new URL(res.headers.get('location') ?? '').pathname).toBe(
            '/fleet'
        )
        expect(res.headers.get('x-request-id')).toBe('locale-corr')
        expect(res.headers.getSetCookie().join(';')).toContain(LOCALE_COOKIE)
        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [url, init] = fetchMock.mock.calls[0] as unknown as [
            string,
            RequestInit & { headers: Record<string, string> },
        ]
        expect(url).toBe('http://bff:3007/i18n/preference')
        expect(init.method).toBe('PUT')
        expect(init.headers.cookie).toBe('session=cookie-secret')
        expect(init.body).toBe(JSON.stringify({ locale: 'en' }))

        const saved = entriesNamed('locale preference saved', 'info')
        expect(saved).toHaveLength(1)
        expect(saved[0]?.args[0]).toMatchObject({
            method: 'POST',
            pathname: '/api/locale',
            status: 303,
            correlationId: 'locale-corr',
        })
        expect(
            JSON.stringify(captured.entries).includes('cookie-secret')
        ).toBe(false)
    })

    it('returns a JSON envelope and logs invalid form bodies', async () => {
        const res = await POST(
            new NextRequest('http://localhost/api/locale', {
                method: 'POST',
                body: 'not-form-data',
                headers: {
                    'content-type': 'application/json',
                    'x-request-id': 'bad-form',
                },
            })
        )
        expect(res.status).toBe(400)
        expect(res.headers.get('cache-control')).toBe('no-store')
        expect(res.headers.get('x-request-id')).toBe('bad-form')
        await expect(res.json()).resolves.toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Invalid form body.',
            correlationId: 'bad-form',
        })
        expect(entriesNamed('locale preference failed', 'warn')[0]?.args[0]).toMatchObject({
            method: 'POST',
            pathname: '/api/locale',
            status: 400,
            correlationId: 'bad-form',
            errorName: expect.any(String),
            upstreamStatus: null,
        })
    })

    it('returns a JSON envelope and logs unsupported locales', async () => {
        const res = await POST(
            localeRequest({ locale: 'xx', returnTo: '/settings' })
        )
        expect(res.status).toBe(400)
        const body = (await res.json()) as {
            code: string
            message: string
            correlationId: string
        }
        expect(body).toMatchObject({
            code: 'BAD_REQUEST',
            message: 'Unsupported locale.',
        })
        expect(res.headers.get('x-request-id')).toBe(body.correlationId)
        expect(entriesNamed('locale preference failed', 'warn')[0]?.args[0]).toMatchObject({
            status: 400,
            errorName: 'UnsupportedLocale',
        })
    })

    it('returns a gateway JSON envelope when API_URL is missing', async () => {
        vi.stubEnv('API_URL', '')
        const res = await POST(localeRequest({ locale: 'en' }))
        expect(res.status).toBe(502)
        const body = (await res.json()) as {
            code: string
            message: string
            correlationId: string
        }
        expect(body).toMatchObject({
            code: 'BAD_GATEWAY',
            message: 'The API could not be reached.',
        })
        expect(res.headers.get('x-request-id')).toBe(body.correlationId)
        expect(entriesNamed('locale preference failed', 'error')[0]?.args[0]).toMatchObject({
            status: 502,
            errorName: 'MissingApiUrl',
        })
    })

    it('returns 502 JSON and logs the captured error when fetch fails', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                throw new TypeError('connect ECONNREFUSED')
            })
        )
        const res = await POST(
            localeRequest(
                { locale: 'en', returnTo: '/settings?token=query-secret' },
                {
                    cookie: 'session=cookie-secret',
                    'x-request-id': 'fail-locale',
                }
            )
        )
        expect(res.status).toBe(502)
        expect(res.headers.get('x-request-id')).toBe('fail-locale')
        await expect(res.json()).resolves.toEqual({
            code: 'BAD_GATEWAY',
            message: 'The API could not be reached.',
            correlationId: 'fail-locale',
        })
        expect(res.headers.getSetCookie()).toEqual([])
        const failure = entriesNamed('locale preference failed', 'error')
        expect(failure).toHaveLength(1)
        expect(failure[0]?.args[0]).toMatchObject({
            method: 'POST',
            pathname: '/api/locale',
            status: 502,
            correlationId: 'fail-locale',
            errorName: 'TypeError',
            upstreamStatus: null,
        })
        const serialized = JSON.stringify(captured.entries)
        expect(serialized).not.toContain('cookie-secret')
        expect(serialized).not.toContain('query-secret')
    })

    it('returns 504 JSON when the preference request times out', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                throw new DOMException('timed out', 'TimeoutError')
            })
        )
        const res = await POST(localeRequest({ locale: 'en' }))
        expect(res.status).toBe(504)
        await expect(res.json()).resolves.toMatchObject({
            code: 'GATEWAY_TIMEOUT',
            message: 'The API did not answer in time.',
        })
        expect(entriesNamed('locale preference failed', 'error')[0]?.args[0]).toMatchObject({
            status: 504,
            errorName: 'TimeoutError',
        })
    })

    it('returns 502 JSON when the BFF refuses the preference', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(null, { status: 503 }))
        )
        const res = await POST(localeRequest({ locale: 'en' }))
        expect(res.status).toBe(502)
        expect(res.headers.getSetCookie()).toEqual([])
        await expect(res.json()).resolves.toMatchObject({
            code: 'BAD_GATEWAY',
        })
        expect(entriesNamed('locale preference failed', 'error')[0]?.args[0]).toMatchObject({
            status: 502,
            errorName: 'UpstreamHttpError',
            upstreamStatus: 503,
        })
    })
})
