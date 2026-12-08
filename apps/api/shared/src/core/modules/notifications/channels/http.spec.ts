import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { postForm, postJson } from './http'

/** A literal public address: the guard checks it without a DNS lookup. */
const PUBLIC_URL = 'https://93.184.216.34/hooks/deployer'

const response = (status: number, body = ''): Response =>
    new Response(body, { status })

describe('the notification HTTP transport', () => {
    beforeEach(() => {
        vi.stubGlobal('fetch', vi.fn())
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('retries a 5xx within the bounded budget and reports the attempts', async () => {
        const fetchMock = vi.mocked(fetch)
        fetchMock
            .mockResolvedValueOnce(response(500))
            .mockResolvedValueOnce(response(503))
            .mockResolvedValueOnce(response(200))

        const result = await postJson(
            PUBLIC_URL,
            { ok: true },
            {},
            { maxAttempts: 3, retryDelayMs: 0, sleep: () => Promise.resolve() }
        )

        expect(result).toEqual({
            delivered: true,
            statusCode: 200,
            attempts: 3,
        })
        expect(fetchMock).toHaveBeenCalledTimes(3)
    })

    it('dead-letters the attempt after the last retry', async () => {
        const fetchMock = vi.mocked(fetch)
        fetchMock.mockImplementation(() =>
            Promise.resolve(response(500, 'backend exploded'))
        )

        const result = await postJson(
            PUBLIC_URL,
            {},
            {},
            { maxAttempts: 2, retryDelayMs: 0, sleep: () => Promise.resolve() }
        )

        expect(result.delivered).toBe(false)
        expect(result.statusCode).toBe(500)
        expect(result.attempts).toBe(2)
        expect(result.error).toContain('HTTP 500')
    })

    it('does not retry a permanent 4xx', async () => {
        const fetchMock = vi.mocked(fetch)
        fetchMock.mockResolvedValue(response(400, 'bad payload'))

        const result = await postJson(PUBLIC_URL, {}, {}, { maxAttempts: 3 })

        expect(result.attempts).toBe(1)
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('refuses a redirect instead of following it to an unvalidated hop', async () => {
        const fetchMock = vi.mocked(fetch)
        fetchMock.mockResolvedValue(response(302))

        const result = await postJson(PUBLIC_URL, {})

        expect(result.delivered).toBe(false)
        expect(result.error).toBe('redirect refused')
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('refuses a loopback target before the first request', async () => {
        const fetchMock = vi.mocked(fetch)

        const result = await postJson('https://127.0.0.1/hook', {})

        expect(result.delivered).toBe(false)
        expect(result.error).toContain('refused')
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it('posts form fields for transports that require them', async () => {
        const fetchMock = vi.mocked(fetch)
        fetchMock.mockResolvedValue(response(200))

        const result = await postForm(PUBLIC_URL, {
            token: 'app-token',
            user: 'user-key',
        })

        const [url, init] = fetchMock.mock.calls[0] ?? []
        expect(url).toBe(PUBLIC_URL)
        expect(init?.body).toBe('token=app-token&user=user-key')
        expect(
            (init?.headers as Record<string, string>)['content-type']
        ).toBe('application/x-www-form-urlencoded')
        expect(result.delivered).toBe(true)
    })
})
