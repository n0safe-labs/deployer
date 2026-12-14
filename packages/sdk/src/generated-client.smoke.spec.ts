import { createServer, type IncomingMessage, type Server } from 'node:http'

import type { AddressInfo } from 'node:net'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// From the package source, not the built entry: the generated client imports
// `../transport/errors`, and `instanceof` compares module identity.
import {
    DeployerError,
    DeployerHttpError,
    DeployerTimeoutError,
} from './index'
import {
    GeneratedDeployerClient,
    createGeneratedDeployerClient,
} from './generated/client'

/**
 * Smoke test for the committed generated client against a real node:http
 * server on port 0. `@orpc/server` is not resolvable from `@deployer/sdk`
 * (it is declared by the BFF/runtime workspaces, not this package), so the
 * fake implements the same wire shapes by hand: JSON bodies, query strings
 * and SSE `data:` frames. Declaring `@orpc/server` + `@orpc/contract` here
 * would let the fake reuse `OpenAPIHandler` like the runtime-sdk spec.
 */

type CapturedRequest = {
    readonly method: string
    readonly url: string
    readonly headers: IncomingMessage['headers']
    readonly body: string
}

const STREAM_FRAME = {
    event: 'message',
    data: {
        at: '2026-01-01T00:00:00.000Z',
        id: 'line-1',
        level: 'info',
        phase: null,
        step: null,
        text: 'hello from the fake',
    },
}

describe('generated client smoke', () => {
    let server: Server
    let baseUrl: string
    let captured: CapturedRequest[]
    let delayMs: number
    let timers: ReturnType<typeof setTimeout>[]

    beforeEach(async () => {
        captured = []
        delayMs = 0
        timers = []

        server = createServer((request, response) => {
            const chunks: Buffer[] = []
            request.on('data', (chunk: Buffer) => {
                chunks.push(chunk)
            })
            request.on('end', () => {
                captured.push({
                    method: request.method ?? '',
                    url: request.url ?? '',
                    headers: request.headers,
                    body: Buffer.concat(chunks).toString('utf8'),
                })
                const url = request.url ?? ''
                const respond = (): void => {
                    if ((request.headers['x-api-key'] ?? '') === 'dk_missing') {
                        response.writeHead(404, {
                            'content-type': 'application/json',
                        })
                        response.end(
                            JSON.stringify({
                                code: 'NOT_FOUND',
                                message:
                                    'Thing was not found; presented Bearer dk_missing.',
                            })
                        )
                        return
                    }
                    if (url.includes('/logs/stream')) {
                        response.writeHead(200, {
                            'content-type': 'text/event-stream',
                        })
                        response.write(
                            `event: message\ndata: ${JSON.stringify(STREAM_FRAME)}\n\n`
                        )
                        response.write(
                            `event: close\ndata: ${JSON.stringify({ event: 'close' })}\n\n`
                        )
                        response.end()
                        return
                    }
                    if (request.method === 'POST' && url === '/groups/tree') {
                        response.writeHead(200, {
                            'content-type': 'application/json',
                        })
                        response.end(JSON.stringify({ allows: [] }))
                        return
                    }
                    if (
                        request.method === 'GET' &&
                        url.startsWith('/projects')
                    ) {
                        response.writeHead(200, {
                            'content-type': 'application/json',
                        })
                        response.end(JSON.stringify({ items: [] }))
                        return
                    }
                    response.writeHead(404, {
                        'content-type': 'application/json',
                    })
                    response.end(JSON.stringify({ code: 'NOT_FOUND' }))
                }
                if (delayMs > 0) {
                    const timer = setTimeout(respond, delayMs)
                    timers.push(timer)
                } else {
                    respond()
                }
            })
        })

        await new Promise<void>((resolve) => {
            server.listen(0, '127.0.0.1', resolve)
        })
        const address = server.address() as AddressInfo
        baseUrl = `http://127.0.0.1:${String(address.port)}`
    })

    afterEach(async () => {
        for (const timer of timers) clearTimeout(timer)
        timers = []
        server.closeAllConnections()
        await new Promise<void>((resolve) => {
            server.close(() => {
                resolve()
            })
        })
    })

    it('sends a typed POST with both auth headers for a dk_ token', async () => {
        const client = new GeneratedDeployerClient({
            baseUrl,
            auth: { kind: 'apiKey', token: 'dk_test123' },
        })

        const result = await client.groups.tree({ body: {} })

        expect(result.allows).toEqual([])
        const request = captured.at(-1)
        expect(request?.method).toBe('POST')
        expect(request?.url).toBe('/groups/tree')
        expect(request?.headers.authorization).toBe('Bearer dk_test123')
        expect(request?.headers['x-api-key']).toBe('dk_test123')
        expect(request?.headers.accept).toBe('application/json')
        expect(request?.headers['content-type']).toContain('application/json')
        expect(request?.body).toBe('{}')
    }, 10_000)

    it('encodes query params and omits x-api-key for a session token', async () => {
        const client = createGeneratedDeployerClient({
            baseUrl,
            auth: { kind: 'apiKey', token: 'session-token-1' },
        })

        const result = await client.projects.list({
            query: { limit: 20, offset: 5, search: 'a b' },
        })

        expect(result.items).toEqual([])
        const request = captured.at(-1)
        expect(request?.url).toContain('/projects?')
        expect(request?.url).toContain('limit=20')
        expect(request?.url).toContain('offset=5')
        expect(request?.url).toContain('search=a+b')
        expect(request?.headers.authorization).toBe('Bearer session-token-1')
        expect(request?.headers['x-api-key']).toBeUndefined()
    }, 10_000)

    it('passes a session cookie through without an authorization header', async () => {
        const client = new GeneratedDeployerClient({
            baseUrl,
            auth: {
                kind: 'sessionCookie',
                cookie: 'better-auth.session_token=abc123',
            },
        })

        await client.projects.list({})

        const request = captured.at(-1)
        expect(request?.headers.cookie).toBe('better-auth.session_token=abc123')
        expect(request?.headers.authorization).toBeUndefined()
    }, 10_000)

    it('streams typed events with an encoded path parameter', async () => {
        const client = new GeneratedDeployerClient({
            baseUrl,
            auth: { kind: 'apiKey', token: 'dk_test123' },
        })

        const events = []
        for await (const event of client.releases.logStream({
            params: { id: 'rel/1' },
            query: { level: 'info' },
        })) {
            events.push(event)
        }

        expect(events).toHaveLength(2)
        expect(events[0]).toMatchObject({
            event: 'message',
            data: { id: 'line-1', text: 'hello from the fake' },
        })
        expect(events[1]).toMatchObject({ event: 'close' })
        const request = captured.at(-1)
        expect(request?.url).toContain('/releases/rel%2F1/logs/stream')
        expect(request?.url).toContain('level=info')
        expect(request?.headers.accept).toBe('text/event-stream')
    }, 10_000)

    it('redacts the credential from a 404 error', async () => {
        const client = new GeneratedDeployerClient({
            baseUrl,
            auth: { kind: 'apiKey', token: 'dk_missing' },
        })

        const error = await client.groups.tree({ body: {} }).then(
            () => undefined,
            (reason: unknown) => reason
        )

        expect(error).toBeInstanceOf(DeployerError)
        expect(error).toBeInstanceOf(DeployerHttpError)
        if (!(error instanceof DeployerHttpError)) {
            throw new Error('expected a DeployerHttpError')
        }
        expect(error.status).toBe(404)
        expect(error.code).toBe('NOT_FOUND')
        expect(error.retryable).toBe(false)
        expect(error.message).not.toContain('dk_missing')
        expect(error.message).toContain('[REDACTED]')
    }, 10_000)

    it('aborts a slow call at the configured timeout', async () => {
        delayMs = 400
        const client = new GeneratedDeployerClient({
            baseUrl,
            auth: { kind: 'apiKey', token: 'dk_test123' },
            timeoutMs: 60,
        })

        const error = await client.groups.tree({ body: {} }).then(
            () => undefined,
            (reason: unknown) => reason
        )

        expect(error).toBeInstanceOf(DeployerTimeoutError)
        if (!(error instanceof DeployerTimeoutError)) {
            throw new Error('expected a DeployerTimeoutError')
        }
        expect(error.retryable).toBe(false)
    }, 10_000)
})
