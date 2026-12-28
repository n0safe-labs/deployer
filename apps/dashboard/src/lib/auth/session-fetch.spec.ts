import { beforeEach, describe, expect, it, vi } from 'vitest'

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
    createSessionFetch,
    type FetchLike,
    type SessionFetchOptions,
} from './session-fetch'

function entriesNamed(message: string, level?: string) {
    return captured.entries.filter(
        (entry) =>
            entry.message === message &&
            (level === undefined || entry.level === level)
    )
}

function logJson(): string {
    return JSON.stringify(captured.entries)
}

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
    beforeEach(() => {
        captured.entries.length = 0
    })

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
        const retries = entriesNamed('session fetch retry', 'info')
        expect(retries).toHaveLength(1)
        expect(retries[0]?.args[0]).toMatchObject({
            pathname: '/api/auth/get-session',
            attempt: 1,
            retryDelayMs: 1,
            errorName: 'TimeoutError',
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
        const retries = entriesNamed('session fetch retry', 'info')
        expect(retries).toHaveLength(1)
        expect(retries[0]?.args[0]).toMatchObject({
            pathname: '/api/auth/get-session',
            attempt: 1,
            retryDelayMs: 1,
            status: 502,
        })
    })

    it('passes a request that is not the session check straight through', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(jsonResponse({ ok: true }))
        )
        const sessionFetch = withShortTimeout(fetchImpl)

        await sessionFetch('http://localhost/api/projects')
        await sessionFetch('http://localhost/api/projects')

        expect(fetchImpl).toHaveBeenCalledTimes(2)
        expect(captured.entries).toHaveLength(0)
    })

    it('logs retries and final failures without query or cookie secrets', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.reject(new TypeError('cookie=cookie-secret-value'))
        )
        const sessionFetch = withShortTimeout(fetchImpl)
        const url = `${SESSION_URL}?token=query-secret`
        const init: RequestInit = {
            headers: {
                cookie: 'better-auth.session_token=cookie-secret-value',
                authorization: 'Bearer auth-secret-value',
            },
        }

        await expect(sessionFetch(url, init)).rejects.toBeInstanceOf(TypeError)

        expect(fetchImpl).toHaveBeenCalledTimes(2)
        const retries = entriesNamed('session fetch retry', 'info')
        expect(retries).toHaveLength(1)
        expect(retries[0]?.args[0]).toMatchObject({
            pathname: '/api/auth/get-session',
            attempt: 1,
            retryDelayMs: 1,
            errorName: 'TypeError',
        })
        const failures = entriesNamed('session fetch failed', 'warn')
        expect(failures).toHaveLength(1)
        expect(failures[0]?.args[0]).toMatchObject({
            pathname: '/api/auth/get-session',
            attempts: 2,
            errorName: 'TypeError',
        })
        for (const secret of [
            'query-secret',
            'cookie-secret-value',
            'auth-secret-value',
        ]) {
            expect(logJson().includes(secret)).toBe(false)
        }
    })

    it('warns when the retry status is still retryable', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve(jsonResponse({ message: 'Unavailable' }, 503))
        )
        const sessionFetch = withShortTimeout(fetchImpl)

        const response = await sessionFetch(SESSION_URL)

        expect(response.status).toBe(503)
        expect(fetchImpl).toHaveBeenCalledTimes(2)
        const failures = entriesNamed('session fetch failed', 'warn')
        expect(failures).toHaveLength(1)
        expect(failures[0]?.args[0]).toMatchObject({
            pathname: '/api/auth/get-session',
            attempts: 2,
            status: 503,
        })
    })

    it('logs a discard failure at debug and still retries', async () => {
        let attempts = 0
        const fetchImpl = vi.fn(() => {
            attempts += 1
            if (attempts > 1) {
                return Promise.resolve(jsonResponse({ session: null }))
            }
            const response = jsonResponse({ message: 'Bad gateway' }, 502)
            if (response.body !== null) {
                vi.spyOn(response.body, 'cancel').mockRejectedValue(
                    new TypeError('stream locked')
                )
            }
            return Promise.resolve(response)
        })
        const sessionFetch = withShortTimeout(fetchImpl)

        const response = await sessionFetch(SESSION_URL)

        expect(response.status).toBe(200)
        const discardLogs = entriesNamed('session fetch discard failed', 'debug')
        expect(discardLogs).toHaveLength(1)
        expect(discardLogs[0]?.args[0]).toMatchObject({
            pathname: '/api/auth/get-session',
            errorName: 'TypeError',
        })
    })

    it('does not retry caller aborts and logs them at debug without secrets', async () => {
        const controller = new AbortController()
        const fetchImpl = vi.fn(
            (
                _input: Parameters<FetchLike>[0],
                init?: Parameters<FetchLike>[1]
            ) =>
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
        const sessionFetch = withShortTimeout(fetchImpl)
        const pending = sessionFetch(`${SESSION_URL}?token=query-secret`, {
            headers: {
                cookie: 'better-auth.session_token=cookie-secret-value',
            },
            signal: controller.signal,
        })
        controller.abort()

        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        expect(fetchImpl).toHaveBeenCalledTimes(1)
        const aborted = entriesNamed('session fetch aborted', 'debug')
        expect(aborted).toHaveLength(1)
        expect(aborted[0]?.args[0]).toMatchObject({
            pathname: '/api/auth/get-session',
            attempt: 1,
            errorName: 'AbortError',
        })
        for (const secret of ['cookie-secret-value', 'query-secret']) {
            expect(logJson().includes(secret)).toBe(false)
        }
    })
})
