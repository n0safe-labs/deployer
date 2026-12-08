import { Duration } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
    HttpTimeout,
    ResponseTooLarge,
    TooManyRedirects,
    type HttpRes,
} from '@deployer/effect-infra'

import {
    MAX_RESPONSE_BYTES,
    NOTIFICATION_HTTP_POLICY,
    NOTIFICATION_HTTP_TIMEOUT_MS,
    postForm,
    postJson,
    type NotificationHttpRequest,
    type RetryOptions,
} from './http'

/** A literal public address: the guard checks it without a DNS lookup. */
const PUBLIC_URL = 'https://93.184.216.34/hooks/deployer'

const response = (status: number): HttpRes => ({
    status,
    headers: {},
    body: new Uint8Array(),
    url: PUBLIC_URL,
})

/** A fake HTTP boundary; the real one is `SafeHttpClient` (see the default-path specs). */
const boundary = (
    handler: (...args: Parameters<NotificationHttpRequest>) => Promise<HttpRes>
): NotificationHttpRequest => vi.fn(handler)

const options = (request: NotificationHttpRequest): RetryOptions => ({
    request,
    maxAttempts: 3,
    retryDelayMs: 0,
    sleep: () => Promise.resolve(),
})

describe('the notification HTTP transport', () => {
    beforeEach(() => {
        vi.stubGlobal('fetch', vi.fn())
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('retries a 5xx within the bounded budget and reports the attempts', async () => {
        const request = boundary(() => Promise.resolve(response(200)))
        vi.mocked(request)
            .mockResolvedValueOnce(response(500))
            .mockResolvedValueOnce(response(503))
            .mockResolvedValueOnce(response(200))

        const result = await postJson(
            PUBLIC_URL,
            { ok: true },
            {},
            options(request)
        )

        expect(result).toEqual({
            delivered: true,
            statusCode: 200,
            attempts: 3,
        })
        expect(request).toHaveBeenCalledTimes(3)
    })

    it('dead-letters the attempt after the last retry', async () => {
        const request = boundary(() => Promise.resolve(response(500)))

        const result = await postJson(
            PUBLIC_URL,
            {},
            {},
            { ...options(request), maxAttempts: 2 }
        )

        expect(result.delivered).toBe(false)
        expect(result.statusCode).toBe(500)
        expect(result.attempts).toBe(2)
        expect(result.error).toBe('HTTP 500')
    })

    it('makes exactly one request on a 5xx when the budget has no retry', async () => {
        const request = boundary(() => Promise.resolve(response(503)))

        const result = await postJson(
            PUBLIC_URL,
            {},
            {},
            { ...options(request), maxAttempts: 1 }
        )

        expect(result).toEqual({
            delivered: false,
            statusCode: 503,
            error: 'HTTP 503',
            attempts: 1,
        })
        expect(request).toHaveBeenCalledTimes(1)
    })

    it('does not retry a permanent 4xx and never echoes its body', async () => {
        const request = boundary(() =>
            Promise.resolve({
                ...response(400),
                body: new TextEncoder().encode('SUPERSECRET'),
            })
        )

        const result = await postJson(PUBLIC_URL, {}, {}, options(request))

        expect(result.attempts).toBe(1)
        expect(result.error).toBe('HTTP 400')
        expect(result.error).not.toContain('SUPERSECRET')
        expect(request).toHaveBeenCalledTimes(1)
    })

    it('refuses a redirect instead of following it to an unvalidated hop', async () => {
        const request = boundary(() =>
            Promise.reject(new TooManyRedirects({ url: PUBLIC_URL, limit: 0 }))
        )

        const result = await postJson(PUBLIC_URL, {}, {}, options(request))

        expect(result.delivered).toBe(false)
        expect(result.error).toBe('redirect refused')
        expect(request).toHaveBeenCalledTimes(1)
    })

    it('does not retry an oversized response', async () => {
        const request = boundary(() =>
            Promise.reject(
                new ResponseTooLarge({
                    url: PUBLIC_URL,
                    limitBytes: MAX_RESPONSE_BYTES,
                })
            )
        )

        const result = await postJson(PUBLIC_URL, {}, {}, options(request))

        expect(result.delivered).toBe(false)
        expect(result.error).toContain('too large')
        expect(request).toHaveBeenCalledTimes(1)
    })

    it('reports a timeout without retrying past the budget', async () => {
        const request = boundary(() =>
            Promise.reject(
                new HttpTimeout({
                    url: PUBLIC_URL,
                    afterMs: NOTIFICATION_HTTP_TIMEOUT_MS,
                })
            )
        )

        const result = await postJson(
            PUBLIC_URL,
            {},
            {},
            { ...options(request), maxAttempts: 1 }
        )

        expect(result.delivered).toBe(false)
        expect(result.error).toBe('target timed out')
    })

    it('uses the SafeHttp policy: https only, no redirects, 10 s and a 16 KiB cap', () => {
        expect(NOTIFICATION_HTTP_POLICY.schemes).toEqual(['https'])
        expect(NOTIFICATION_HTTP_POLICY.followRedirects).toBe(0)
        expect(Duration.toMillis(NOTIFICATION_HTTP_POLICY.timeout)).toBe(
            NOTIFICATION_HTTP_TIMEOUT_MS
        )
        expect(NOTIFICATION_HTTP_POLICY.maxBytes).toBe(MAX_RESPONSE_BYTES)
    })

    it('refuses a loopback target before the first request', async () => {
        const result = await postJson('https://127.0.0.1/hook', {})

        expect(result.delivered).toBe(false)
        expect(result.error).toContain('refused')
        expect(fetch).not.toHaveBeenCalled()
    })

    it('refuses plain http even when a legacy row still names it', async () => {
        const result = await postJson('http://93.184.216.34/hook', {})

        expect(result.delivered).toBe(false)
        expect(result.error).toContain('refused')
        expect(fetch).not.toHaveBeenCalled()
    })

    it('resolves once, pins the checked address and never re-resolves', async () => {
        const resolve = vi.fn(() =>
            Promise.resolve([{ address: '93.184.216.34', family: 4 }])
        )
        vi.mocked(fetch).mockResolvedValue(new Response('', { status: 200 }))

        const result = await postJson(
            'https://hooks.example.com/hook',
            { ok: true },
            {},
            { resolve }
        )

        expect(result.delivered).toBe(true)
        expect(resolve).toHaveBeenCalledTimes(1)
        const [called, init] = vi.mocked(fetch).mock.calls[0] ?? []
        expect(called).toBeInstanceOf(URL)
        expect((called as URL).hostname).toBe('93.184.216.34')
        expect(
            (init?.headers as Record<string, string> | undefined)?.Host
        ).toBe('hooks.example.com')
    })

    it('re-validates and re-resolves the target on every retry', async () => {
        const resolve = vi.fn(() =>
            Promise.resolve([{ address: '93.184.216.34', family: 4 }])
        )
        vi.mocked(fetch)
            .mockResolvedValueOnce(new Response('', { status: 500 }))
            .mockResolvedValueOnce(new Response('', { status: 200 }))

        const result = await postJson(
            'https://hooks.example.com/hook',
            {},
            {},
            {
                resolve,
                maxAttempts: 2,
                retryDelayMs: 0,
                sleep: () => Promise.resolve(),
            }
        )

        expect(result).toMatchObject({ delivered: true, attempts: 2 })
        expect(resolve).toHaveBeenCalledTimes(2)
    })

    it('caps a successful response body instead of buffering it', async () => {
        vi.mocked(fetch).mockResolvedValue(
            new Response('x'.repeat(MAX_RESPONSE_BYTES + 1), { status: 200 })
        )

        const result = await postJson(
            PUBLIC_URL,
            {},
            {},
            {
                resolve: () =>
                    Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
            }
        )

        expect(result.delivered).toBe(false)
        expect(result.error).toContain('too large')
    })

    it('posts form fields for transports that require them', async () => {
        const request = boundary(() => Promise.resolve(response(200)))

        const result = await postForm(
            PUBLIC_URL,
            {
                token: 'app-token',
                user: 'user-key',
            },
            {},
            options(request)
        )

        const [sent] = vi.mocked(request).mock.calls[0] ?? []
        expect(sent?.url).toBe(PUBLIC_URL)
        expect(sent?.body).toBe('token=app-token&user=user-key')
        expect(sent?.headers?.['content-type']).toBe(
            'application/x-www-form-urlencoded'
        )
        expect(result.delivered).toBe(true)
    })
})
