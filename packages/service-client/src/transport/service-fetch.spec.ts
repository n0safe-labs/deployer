import { Cause, Effect, Exit } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ServiceTimeout, ServiceUnreachable } from '../errors'

import { callService, makeServiceFetch } from './service-fetch'

const options = (headers: () => Record<string, string> = () => ({})) => ({
    service: 'identity',
    origin: 'http://identity:3001',
    headers,
})

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('callService', () => {
    it("reads the headers at call time and merges them over the request's own", async () => {
        const fetchMock = vi.fn().mockResolvedValue(
            new Response('{}', {
                headers: { 'content-type': 'application/json' },
            })
        )
        vi.stubGlobal('fetch', fetchMock)
        let session = 'alice'
        const call = () =>
            Effect.runPromise(
                callService(
                    options(() => ({ authorization: session })),
                    'http://x/y',
                    { headers: { accept: 'json' } }
                )
            )

        await call()
        session = 'bob'
        await call()

        expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({
            accept: 'json',
            authorization: 'alice',
        })
        expect(fetchMock.mock.calls[1]?.[1]?.headers).toEqual({
            accept: 'json',
            authorization: 'bob',
        })
    })

    it('fails with a ServiceTimeout when the service never answers', async () => {
        // Ignores the abort signal, like a wedged peer: only the deadline can end this call.
        vi.stubGlobal(
            'fetch',
            vi.fn(() => new Promise<Response>(() => undefined))
        )
        const exit = await Effect.runPromiseExit(
            callService({ ...options(), timeoutMs: 20 }, 'http://x/y')
        )
        const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null

        expect(failure).toBeInstanceOf(ServiceTimeout)
        expect((failure as ServiceTimeout).publicMessage()).toContain(
            'did not answer within 20 ms'
        )
    })

    it('retries a failed connection once for an idempotent method', async () => {
        const fetchMock = vi
            .fn()
            .mockRejectedValueOnce(new TypeError('ECONNREFUSED'))
            .mockResolvedValue(
                new Response('{}', {
                    headers: { 'content-type': 'application/json' },
                })
            )
        vi.stubGlobal('fetch', fetchMock)

        await Effect.runPromise(
            callService(options(), 'http://x/y', { method: 'GET' })
        )

        expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    it('never retries a POST whose connection failed', async () => {
        const fetchMock = vi
            .fn()
            .mockRejectedValue(new TypeError('ECONNREFUSED'))
        vi.stubGlobal('fetch', fetchMock)

        const exit = await Effect.runPromiseExit(
            callService(options(), 'http://x/y', { method: 'POST' })
        )

        expect(Exit.isFailure(exit)).toBe(true)
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('re-mints the credential and replays a 401 once, for any method', async () => {
        let token = 'expired'
        const fetchMock = vi.fn((_request: unknown, init?: RequestInit) => {
            const authorization = (init?.headers as Record<string, string>)
                .authorization
            if (authorization === 'expired') token = 'fresh'
            return Promise.resolve(
                new Response(
                    authorization === 'fresh' ? '{}' : 'Unauthorized',
                    {
                        status: authorization === 'fresh' ? 200 : 401,
                        headers: { 'content-type': 'application/json' },
                    }
                )
            )
        })
        vi.stubGlobal('fetch', fetchMock)

        await Effect.runPromise(
            callService(
                options(() => ({ authorization: token })),
                'http://x/y',
                { method: 'POST' }
            )
        )

        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(
            (fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>)
                .authorization
        ).toBe('fresh')
    })

    it('does not replay a 401 when re-minting produced the same credential', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValue(new Response('Unauthorized', { status: 401 }))
        vi.stubGlobal('fetch', fetchMock)

        const response = await Effect.runPromise(
            callService(
                options(() => ({ authorization: 'anonymous' })),
                'http://x/y',
                { method: 'POST' }
            )
        )

        expect(response.status).toBe(401)
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('fails with ServiceUnreachable naming the service when the connection fails', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockRejectedValue(new TypeError('fetch failed'))
        )
        const exit = await Effect.runPromiseExit(
            callService(options(), 'http://x/y')
        )
        const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : null
        expect(failure).toBeInstanceOf(ServiceUnreachable)
        expect((failure as ServiceUnreachable).publicMessage()).toBe(
            "Service 'identity' (http://identity:3001) is unreachable: fetch failed"
        )
    })

    it('rewrites a plain-text error answer into the oRPC error shape', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValue(
                    new Response('Unauthorized', { status: 401 })
                )
        )
        const response = await Effect.runPromise(
            callService(options(), 'http://x/y')
        )
        expect(response.status).toBe(401)
        expect(await response.json()).toMatchObject({ code: 'UNAUTHORIZED' })
    })
})

describe('makeServiceFetch', () => {
    it('rejects with the original ServiceUnreachable, not a wrapper', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockRejectedValue(new Error('ECONNREFUSED'))
        )
        await expect(
            makeServiceFetch(options())('http://x/y')
        ).rejects.toBeInstanceOf(ServiceUnreachable)
    })

    it("aborts the request when the caller's signal aborts", async () => {
        let seen: AbortSignal | undefined
        vi.stubGlobal(
            'fetch',
            vi.fn((_request: unknown, init?: RequestInit) => {
                seen = init?.signal ?? undefined
                return new Promise(() => undefined)
            })
        )
        const controller = new AbortController()
        const pending = makeServiceFetch(options())('http://x/y', {
            signal: controller.signal,
        })
        await Promise.resolve()
        controller.abort()
        await expect(pending).rejects.toBeDefined()
        expect(seen?.aborted).toBe(true)
    })

    it("keeps the caller's signal on the response after the headers arrived", async () => {
        let seen: AbortSignal | undefined
        vi.stubGlobal(
            'fetch',
            vi.fn((_request: unknown, init?: RequestInit) => {
                seen = init?.signal ?? undefined
                // The headers are in: an SSE request has now opened its stream and the
                // Effect that made the call is about to complete successfully.
                return Promise.resolve(
                    new Response(
                        new ReadableStream({
                            start(controller) {
                                controller.enqueue(
                                    new TextEncoder().encode(
                                        'event: message\ndata: {}\n\n'
                                    )
                                )
                            },
                        }),
                        {
                            status: 200,
                            headers: { 'content-type': 'text/event-stream' },
                        }
                    )
                )
            })
        )
        const controller = new AbortController()

        await makeServiceFetch(options())('http://x/y', {
            signal: controller.signal,
        })

        // The caller's controller still owns the body: aborting it must close the
        // response stream rather than leave the socket live after the call returned.
        expect(seen?.aborted).toBe(false)
        controller.abort()
        expect(seen?.aborted).toBe(true)
    })
})
