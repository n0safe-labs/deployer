import { describe, expect, it, vi } from 'vitest'

import {
    createSessionFetch,
    type FetchLike,
    type SessionFetchOptions,
} from './session-fetch'

const SESSION_URL = 'http://localhost/api/auth/get-session'

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

/**
 * Every test uses a short timeout so the `AbortSignal.timeout` timers never outlive the
 * run.
 */
function withShortTimeout(
    fetchImpl: FetchLike,
    overrides: Partial<SessionFetchOptions> = {}
) {
    return createSessionFetch({
        fetchImpl,
        timeoutMs: 200,
        retryDelayMs: 1,
        ...overrides,
    })
}

describe('createSessionFetch', () => {
    it('coalesces concurrent session checks into one request', async () => {
        let release: (response: Response) => void = () => undefined
        const answer = new Promise<Response>((resolve) => {
            release = resolve
        })
        const fetchImpl = vi.fn(() => answer)
        const sessionFetch = withShortTimeout(fetchImpl)

        const first = sessionFetch(SESSION_URL)
        const second = sessionFetch(SESSION_URL)

        release(jsonResponse({ session: { id: 'session-1' } }))
        const [a, b] = await Promise.all([first, second])

        expect(fetchImpl).toHaveBeenCalledTimes(1)
        expect(a).not.toBe(b)
        await expect(a.json()).resolves.toEqual({
            session: { id: 'session-1' },
        })
        await expect(b.json()).resolves.toEqual({
            session: { id: 'session-1' },
        })
    })

    it('reuses a successful answer for a second call inside the cache window', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(jsonResponse({ session: null }))
        )
        const sessionFetch = withShortTimeout(fetchImpl)

        const first = await sessionFetch(SESSION_URL)
        const second = await sessionFetch(SESSION_URL)

        expect(fetchImpl).toHaveBeenCalledTimes(1)
        await expect(first.json()).resolves.toEqual({ session: null })
        await expect(second.json()).resolves.toEqual({ session: null })
    })

    it('aborts a timed-out attempt and retries it once', async () => {
        let attempts = 0
        const fetchImpl = vi.fn(
            (
                _input: Parameters<FetchLike>[0],
                init?: Parameters<FetchLike>[1]
            ) => {
                attempts += 1
                if (attempts > 1) {
                    return Promise.resolve(
                        jsonResponse({ session: { id: 'session-1' } })
                    )
                }
                const signal = init?.signal ?? undefined
                return new Promise<Response>((_resolve, reject) => {
                    signal?.addEventListener('abort', () => {
                        const reason: unknown = signal.reason
                        reject(
                            reason instanceof Error
                                ? reason
                                : new Error('The session check was aborted')
                        )
                    })
                })
            }
        )
        const sessionFetch = withShortTimeout(fetchImpl, {
            timeoutMs: 20,
            retryDelayMs: 1,
        })

        const response = await sessionFetch(SESSION_URL)

        expect(attempts).toBe(2)
        await expect(response.json()).resolves.toEqual({
            session: { id: 'session-1' },
        })
    })

    it('does not retry a 401', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(jsonResponse({ message: 'Unauthorized' }, 401))
        )
        const sessionFetch = withShortTimeout(fetchImpl)

        const response = await sessionFetch(SESSION_URL)

        expect(response.status).toBe(401)
        expect(fetchImpl).toHaveBeenCalledTimes(1)
    })

    it('retries a 502 once', async () => {
        let attempts = 0
        const fetchImpl = vi.fn(() => {
            attempts += 1
            return Promise.resolve(
                attempts === 1
                    ? jsonResponse({ message: 'Bad gateway' }, 502)
                    : jsonResponse({ session: null })
            )
        })
        const sessionFetch = withShortTimeout(fetchImpl)

        const response = await sessionFetch(SESSION_URL)

        expect(attempts).toBe(2)
        expect(response.status).toBe(200)
    })

    it('passes a request that is not the session check straight through', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(jsonResponse({ ok: true }))
        )
        const sessionFetch = withShortTimeout(fetchImpl)

        await sessionFetch('http://localhost/api/projects')
        await sessionFetch('http://localhost/api/projects')

        expect(fetchImpl).toHaveBeenCalledTimes(2)
    })
})
