import { describe, expect, expectTypeOf, it } from 'vitest'

import { DeployerClient } from './client'
import {
    DeployerAbortError,
    DeployerHttpError,
    DeployerInvalidResponseError,
    DeployerTimeoutError,
} from '../transport/errors'

import type { FetchLike } from '../transport/http'

type ObservedCall = {
    readonly url: string
    readonly init: RequestInit
}

const RELEASE_ID = '7f1f0a3e-5c8d-4f3a-9b2e-6d4c8a1e0b72'

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

function textResponse(body: string, status: number): Response {
    return new Response(body, {
        status,
        headers: { 'content-type': 'text/plain' },
    })
}

function headersOf(init: RequestInit): Headers {
    return new Headers(init.headers)
}

function recordingFetch(
    calls: ObservedCall[],
    respond: (call: ObservedCall) => Response
): FetchLike {
    return async (url, init) => {
        const call = { url, init }
        calls.push(call)
        return respond(call)
    }
}

describe('DeployerClient transport', () => {
    it('rejects credentials, queries and fragments in baseUrl', () => {
        const make = (baseUrl: string): DeployerClient =>
            new DeployerClient({
                baseUrl,
                token: 'token',
                fetch: async () => new Response(),
            })

        expect(() => make('https://user:pass@api.example.test')).toThrow(
            /credentials/u
        )
        expect(() => make('https://api.example.test?x=1')).toThrow(/query/u)
        expect(() => make('https://api.example.test#hash')).toThrow(/fragment/u)
    })

    it('sends both auth spellings for an API key and joins a base path', async () => {
        const calls: ObservedCall[] = []
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test/api/',
            token: 'dk_live_123',
            fetch: recordingFetch(calls, () =>
                jsonResponse({ items: [], total: 0 })
            ),
            headers: {
                'x-trace-id': 'trace-1',
                accept: 'text/plain',
                authorization: 'Basic must-not-win',
            },
        })

        const page = await client.projects.list({ query: { limit: 5 } })

        expect(page).toEqual({ items: [], total: 0 })
        expect(calls).toHaveLength(1)
        const [call] = calls
        expect(call?.url).toBe('https://api.example.test/api/projects?limit=5')

        const headers = headersOf(call!.init)
        expect(headers.get('authorization')).toBe('Bearer dk_live_123')
        expect(headers.get('x-api-key')).toBe('dk_live_123')
        expect(headers.get('x-trace-id')).toBe('trace-1')
        expect(headers.get('accept')).toBe('application/json')
    })

    it('does not invent x-api-key for a session token', async () => {
        const calls: ObservedCall[] = []
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            fetch: recordingFetch(calls, () => jsonResponse([])),
        })

        await client.backups.list({})

        const headers = headersOf(calls[0]!.init)
        expect(headers.get('authorization')).toBe('Bearer session-token')
        expect(headers.get('x-api-key')).toBeNull()
    })

    it('encodes contract path params and keeps the typed input/output', async () => {
        const calls: ObservedCall[] = []
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test/',
            token: 'session-token',
            fetch: recordingFetch(calls, () =>
                jsonResponse({
                    id: RELEASE_ID,
                    status: 'success',
                    notChecked: [],
                })
            ),
        })

        const release = await client.releases.get({
            params: { id: RELEASE_ID },
        })

        expect(calls[0]?.url).toBe(
            `https://api.example.test/releases/run/${RELEASE_ID}`
        )
        expect(release.id).toBe(RELEASE_ID)
        expectTypeOf(release.id).toEqualTypeOf<string>()
        expectTypeOf(release.status).toEqualTypeOf<
            | 'pending'
            | 'awaiting_approval'
            | 'queued'
            | 'building'
            | 'deploying'
            | 'success'
            | 'failed'
            | 'cancelled'
        >()
    })

    it('normalizes a declared oRPC error to status, code and body', async () => {
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            fetch: async () =>
                jsonResponse(
                    {
                        defined: true,
                        code: 'NOT_FOUND',
                        message: 'Project missing',
                        data: {
                            statusCode: 404,
                            code: 'NOT_FOUND',
                            message: 'Project missing',
                            orpcCode: 'NOT_FOUND',
                        },
                    },
                    404
                ),
        })

        const error = await client.projects
            .get({ params: { projectId: 'missing' } })
            .then(
                () => null,
                (cause: unknown) => cause
            )

        expect(error).toBeInstanceOf(DeployerHttpError)
        const httpError = error as DeployerHttpError
        expect(httpError.kind).toBe('http')
        expect(httpError.status).toBe(404)
        expect(httpError.code).toBe('NOT_FOUND')
        expect(httpError.message).toContain('Project missing')
        expect(httpError.body).toMatchObject({
            data: { statusCode: 404, message: 'Project missing' },
        })
    })

    it('keeps a plain-text refusal as an HTTP error', async () => {
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            fetch: async () => textResponse('Unauthorized', 401),
        })

        const error = await client.backups.list({}).then(
            () => null,
            (cause: unknown) => cause
        )

        expect(error).toBeInstanceOf(DeployerHttpError)
        expect((error as DeployerHttpError).status).toBe(401)
        expect((error as DeployerHttpError).kind).toBe('http')
    })

    it('reports a successful but unreadable body as invalid-response', async () => {
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            fetch: async () =>
                new Response('{not json', {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                }),
        })

        const error = await client.backups.list({}).then(
            () => null,
            (cause: unknown) => cause
        )

        expect(error).toBeInstanceOf(DeployerInvalidResponseError)
        expect((error as DeployerInvalidResponseError).kind).toBe(
            'invalid-response'
        )
    })

    it('turns the deadline into DeployerTimeoutError', async () => {
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            timeoutMs: 10,
            fetch: (_url, init) =>
                new Promise((_resolve, reject) => {
                    init.signal?.addEventListener(
                        'abort',
                        () => {
                            reject(
                                new DOMException(
                                    'The operation was aborted.',
                                    'AbortError'
                                )
                            )
                        },
                        { once: true }
                    )
                }),
        })

        const error = await client.backups.list({}).then(
            () => null,
            (cause: unknown) => cause
        )

        expect(error).toBeInstanceOf(DeployerTimeoutError)
        expect((error as DeployerTimeoutError).kind).toBe('timeout')
    })

    it('turns a caller abort into DeployerAbortError', async () => {
        const controller = new AbortController()
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            timeoutMs: 5_000,
            fetch: (_url, init) => {
                if (init.signal?.aborted === true) {
                    return Promise.reject(
                        new DOMException(
                            'The operation was aborted.',
                            'AbortError'
                        )
                    )
                }
                return new Promise((_resolve, reject) => {
                    init.signal?.addEventListener(
                        'abort',
                        () => {
                            reject(
                                new DOMException(
                                    'The operation was aborted.',
                                    'AbortError'
                                )
                            )
                        },
                        { once: true }
                    )
                })
            },
        })

        const pending = client.backups.list({}, { signal: controller.signal })
        await new Promise((resolve) => setTimeout(resolve, 5))
        controller.abort()

        const error = await pending.then(
            () => null,
            (cause: unknown) => cause
        )

        expect(error).toBeInstanceOf(DeployerAbortError)
        expect((error as DeployerAbortError).kind).toBe('aborted')
    })

    it('never puts the token in an error message or body', async () => {
        const token = 'dk_super_secret_token'
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token,
            fetch: async () =>
                jsonResponse(
                    {
                        defined: true,
                        code: 'FORBIDDEN',
                        message: `refused ${token}`,
                        data: {
                            statusCode: 403,
                            code: 'FORBIDDEN',
                            message: `refused ${token}`,
                            orpcCode: 'FORBIDDEN',
                        },
                    },
                    403
                ),
        })

        const error = await client.backups.list({}).then(
            () => null,
            (cause: unknown) => cause
        )

        expect(error).toBeInstanceOf(DeployerHttpError)
        const serialized = JSON.stringify({
            message: (error as Error).message,
            stack: (error as Error).stack,
            body: (error as DeployerHttpError).body,
        })
        expect(serialized).not.toContain(token)
        expect(serialized).toContain('[REDACTED]')
    })
})

describe('DeployerClient.waitForRelease', () => {
    it('returns the first settled release and reads the contract path', async () => {
        const calls: ObservedCall[] = []
        let reads = 0
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            fetch: recordingFetch(calls, () => {
                reads += 1
                return jsonResponse({
                    id: RELEASE_ID,
                    status: reads === 1 ? 'building' : 'success',
                })
            }),
        })

        const release = await client.waitForRelease(
            { releaseId: RELEASE_ID },
            { intervalMs: 0 }
        )

        expect(release.status).toBe('success')
        expect(reads).toBe(2)
        expect(calls.map((call) => call.url)).toEqual([
            `https://api.example.test/releases/run/${RELEASE_ID}`,
            `https://api.example.test/releases/run/${RELEASE_ID}`,
        ])
    })

    it('applies the caller deadline while waiting', async () => {
        const client = new DeployerClient({
            baseUrl: 'https://api.example.test',
            token: 'session-token',
            fetch: async () =>
                jsonResponse({ id: RELEASE_ID, status: 'building' }),
        })

        const error = await client
            .waitForRelease(RELEASE_ID, {
                intervalMs: 5,
                timeoutMs: 15,
            })
            .then(
                () => null,
                (cause: unknown) => cause
            )

        expect(error).toBeInstanceOf(DeployerTimeoutError)
    })
})
