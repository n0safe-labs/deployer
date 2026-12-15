import { describe, expect, it, vi } from 'vitest'

import { normalizeLogDrainFilter } from './log-drain.rules'
import { LogDrainSender } from './log-drain.sender'

import type { LogDrainDestination, LogDrainRecord } from './log-drain.types'

const drain = (
    overrides: Partial<LogDrainDestination> = {}
): LogDrainDestination => ({
    id: 'drain-1',
    name: 'Drain',
    kind: 'webhook',
    url: 'https://logs.example.com/ingest',
    enabled: true,
    headers: { 'X-Scope-OrgID': 'tenant' },
    token: 'secret-token',
    filters: normalizeLogDrainFilter(null),
    batchSize: 10,
    flushIntervalMs: 1000,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

const record = (): LogDrainRecord => ({
    id: 'line-1',
    deploymentId: 'deployment-1',
    serviceId: 'service-1',
    projectId: 'project-1',
    serviceName: 'api',
    environment: 'production',
    level: 'info',
    message: 'hello',
    phase: null,
    step: null,
    stage: null,
    timestamp: new Date('2026-01-01T00:00:00.000Z'),
})

const resolvesPublic = () =>
    Promise.resolve([{ address: '93.184.216.34', family: 4 }])

describe('LogDrainSender', () => {
    it('sends only configured, non-framing headers and the bearer token', async () => {
        let seen: RequestInit | undefined
        const sender = new LogDrainSender.live({
            fetch: (_url, init) => {
                seen = init
                return Promise.resolve(new Response('', { status: 202 }))
            },
            resolve: resolvesPublic,
        })
        const result = await sender.send(drain(), [record()])
        expect(result).toEqual({
            delivered: true,
            statusCode: 202,
            error: null,
        })
        const headers = new Headers(seen?.headers)
        expect(headers.get('authorization')).toBe('Bearer secret-token')
        expect(headers.get('x-scope-orgid')).toBe('tenant')
        expect(headers.get('content-type')).toBe('application/json')
        expect(headers.get('host')).toBeNull()
        const body = typeof seen?.body === 'string' ? seen.body : ''
        expect(body).not.toContain('secret-token')
    })

    it('refuses a target the SSRF guard rejects without calling fetch', async () => {
        const http = vi.fn()
        const sender = new LogDrainSender.live({
            fetch: http,
            resolve: () =>
                Promise.resolve([{ address: '127.0.0.1', family: 4 }]),
        })
        const result = await sender.send(drain(), [record()])
        expect(result.delivered).toBe(false)
        expect(http).not.toHaveBeenCalled()
    })

    it('refuses a redirect instead of following it', async () => {
        const sender = new LogDrainSender.live({
            fetch: () =>
                Promise.resolve(
                    new Response('', {
                        status: 302,
                        headers: { location: 'http://127.0.0.1/x' },
                    })
                ),
            resolve: resolvesPublic,
        })
        const result = await sender.send(drain(), [record()])
        expect(result).toMatchObject({
            delivered: false,
            statusCode: 302,
            error: 'redirect refused',
        })
    })

    it('redacts a secret-shaped response body in the recorded error', async () => {
        const sender = new LogDrainSender.live({
            fetch: () =>
                Promise.resolve(
                    new Response('password=hunter2 token=abc123secret', {
                        status: 500,
                    })
                ),
            resolve: resolvesPublic,
        })
        const result = await sender.send(drain(), [record()])
        expect(result.delivered).toBe(false)
        expect(result.error).not.toContain('hunter2')
        expect(result.error).not.toContain('abc123secret')
    })

    it('redacts the drain’s own token and header values from an error body', async () => {
        const own = 'drain-own-value-123'
        const sender = new LogDrainSender.live({
            fetch: () =>
                Promise.resolve(
                    new Response(`rejected credential ${own}`, {
                        status: 401,
                    })
                ),
            resolve: resolvesPublic,
        })
        const result = await sender.send(
            drain({
                token: own,
                headers: { 'X-Scope-OrgID': own, 'X-Other': `${own}-2` },
            }),
            [record()]
        )
        expect(result.delivered).toBe(false)
        expect(result.error).not.toContain(own)
        expect(result.error).toContain('***')
    })

    it('keeps the refusal reason but never the target host', async () => {
        const sender = new LogDrainSender.live({
            fetch: () => Promise.reject(new Error('should not be called')),
            resolve: () =>
                Promise.resolve([{ address: '127.0.0.1', family: 4 }]),
        })
        const result = await sender.send(
            drain({ url: 'https://private.example.com/hook?token=query-123' }),
            [record()]
        )
        expect(result.delivered).toBe(false)
        expect(result.error).toContain('The target')
        expect(result.error).not.toContain('private.example.com')
        expect(result.error).not.toContain('/hook')
        expect(result.error).not.toContain('query-123')
    })

    it('redacts the target URL/host/path/query and configured header values from a response body', async () => {
        const ownToken = 'secret-token-999'
        const headerValue = 'tenant-header-secret'
        const target =
            'https://logs.example.com/private/ingest?api_key=body-query-secret'
        const sender = new LogDrainSender.live({
            fetch: () =>
                Promise.resolve(
                    new Response(
                        `echo ${target} host logs.example.com path /private/ingest query body-query-secret token ${ownToken} header ${headerValue} ${'z'.repeat(600)}`,
                        { status: 403 }
                    )
                ),
            resolve: resolvesPublic,
        })
        const result = await sender.send(
            drain({
                url: target,
                token: ownToken,
                headers: { 'X-Tenant': headerValue },
            }),
            [record()]
        )
        expect(result.delivered).toBe(false)
        expect(result.statusCode).toBe(403)
        expect(result.error).not.toContain('logs.example.com')
        expect(result.error).not.toContain('/private/ingest')
        expect(result.error).not.toContain('body-query-secret')
        expect(result.error).not.toContain(ownToken)
        expect(result.error).not.toContain(headerValue)
        expect(result.error!.length).toBeLessThanOrEqual(301)
    })

    it('maps network, TLS and timeout failures to bounded categories without the URL', async () => {
        for (const error of [
            Object.assign(
                new Error('connect ECONNREFUSED https://logs.example.com/x'),
                {
                    name: 'Error',
                }
            ),
            Object.assign(
                new Error('certificate has expired for logs.example.com'),
                {
                    name: 'Error',
                }
            ),
            Object.assign(
                new Error('timed out calling https://logs.example.com/x'),
                {
                    name: 'TimeoutError',
                }
            ),
        ]) {
            const sender = new LogDrainSender.live({
                fetch: () => Promise.reject(error),
                resolve: resolvesPublic,
            })
            const result = await sender.send(
                drain({ url: 'https://logs.example.com/x?secret=query-1' }),
                [record()]
            )
            expect(result.delivered).toBe(false)
            expect(result.statusCode).toBeNull()
            expect(result.error).not.toBeNull()
            expect(result.error).not.toContain('logs.example.com')
            expect(result.error).not.toContain('query-1')
            expect(result.error!.length).toBeLessThanOrEqual(301)
        }
    })
})
