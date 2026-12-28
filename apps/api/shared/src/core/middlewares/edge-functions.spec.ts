import { EventEmitter } from 'node:events'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { accessLog, accessLogEdge } from './access-log.edge'
import { getInternalErrorRequestContext } from './internal-error/internal-error-context'
import { requestContext } from './internal-error/request-context.edge'
import { ssrAuthRedirect } from './ssr-auth-redirect.edge'

import type { Request, Response } from 'express'

const log = vi.hoisted(() => ({
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
}))
vi.mock('@n0safe-labs/logger', () => ({ logger: { scope: () => log } }))

const request = (
    over: Record<string, unknown> = {},
    headers: Record<string, string> = {}
) =>
    ({
        ip: '127.0.0.1',
        method: 'GET',
        originalUrl: '/api/things',
        headers,
        get: (name: string) => headers[name],
        ...over,
    }) as unknown as Request

function response(statusCode = 200) {
    const emitter = new EventEmitter()
    const res = Object.assign(emitter, {
        statusCode,
        statusMessage: 'OK',
        get: () => '1024',
        setHeader: vi.fn(),
        redirect: vi.fn(),
        end: vi.fn(),
    })
    return {
        res: res as unknown as Response,
        close: () => emitter.emit('close'),
        raw: res,
    }
}

function withRequestContext(req: Request) {
    requestContext()(
        req,
        { setHeader: vi.fn() } as unknown as Response,
        vi.fn()
    )
}

beforeEach(() => {
    vi.clearAllMocks()
})

describe('accessLog', () => {
    it('calls next, logs one structured record on close, and never ends the response', () => {
        const next = vi.fn()
        const req = request(
            {},
            { 'x-request-id': 'req-1', 'x-correlation-id': 'corr-1' }
        )
        withRequestContext(req)
        const { res, close, raw } = response(200)

        accessLog()(req, res, next)

        expect(next).toHaveBeenCalledOnce()
        expect(log.debug).not.toHaveBeenCalled()
        close()
        expect(log.debug).toHaveBeenCalledOnce()
        expect(raw.end).not.toHaveBeenCalled()

        const [message, fields] = log.debug.mock.calls[0] ?? []
        expect(message).toBe('http request')
        expect(fields).toMatchObject({
            method: 'GET',
            path: '/api/things',
            status: 200,
            requestId: 'req-1',
            correlationId: 'corr-1',
            caller: '127.0.0.1',
            durationMs: expect.any(Number),
        })
        expect(
            (fields as { durationMs: number }).durationMs
        ).toBeGreaterThanOrEqual(0)
    })

    it('logs the pathname only and never headers, cookies or query values', () => {
        const req = request(
            { originalUrl: '/api/things?token=secret-query&password=hunter2' },
            {
                authorization: 'Bearer secret-token',
                cookie: 'session=secret-cookie',
                referer: 'https://example.test/secret-referer',
                'user-agent': 'secret-agent',
            }
        )
        withRequestContext(req)
        const { res, close } = response(200)

        accessLog()(req, res, vi.fn())
        close()

        const fields = log.debug.mock.calls[0]?.[1] as Record<string, unknown>
        expect(fields).toMatchObject({ path: '/api/things' })
        expect(fields).not.toHaveProperty('originalUrl')
        expect(fields).not.toHaveProperty('query')
        expect(fields).not.toHaveProperty('headers')
        const serialized = JSON.stringify(log.debug.mock.calls)
        for (const sensitive of [
            'secret-query',
            'hunter2',
            'secret-token',
            'secret-cookie',
            'secret-referer',
            'secret-agent',
            'token',
            'password',
            'authorization',
            'cookie',
            'referer',
            'user-agent',
        ]) {
            expect(serialized).not.toContain(sensitive)
        }
    })

    it('falls back to req.url when originalUrl is absent', () => {
        const { res, close } = response(200)
        accessLog()(
            request({ originalUrl: undefined, url: '/fallback?x=1' }),
            res,
            vi.fn()
        )
        close()

        expect(log.debug.mock.calls[0]?.[1]).toMatchObject({
            path: '/fallback',
        })
    })

    it('maps 5xx to error, 4xx to warn, and everything else to debug', () => {
        for (const [status, level] of [
            [500, log.error],
            [503, log.error],
            [400, log.warn],
            [404, log.warn],
            [302, log.debug],
            [204, log.debug],
        ] as const) {
            vi.clearAllMocks()
            const { res, close } = response(status)
            accessLog()(request(), res, vi.fn())
            close()

            expect(level).toHaveBeenCalledOnce()
            expect(level.mock.calls[0]?.[1]).toMatchObject({ status })
        }
    })

    it('logs health probes at debug and skips metrics and favicon only', () => {
        for (const url of ['/health', '/health/ready', '/health/live?p=1']) {
            vi.clearAllMocks()
            const { res, close } = response(200)
            accessLog()(request({ originalUrl: url }), res, vi.fn())
            close()

            expect(log.debug).toHaveBeenCalledOnce()
            expect(log.debug.mock.calls[0]?.[1]).toMatchObject({
                path: url.split('?')[0],
            })
        }

        for (const url of [
            '/metrics',
            '/metrics?x=1',
            '/metrics/prometheus',
            '/favicon.ico',
            '/favicon.ico?v=2',
        ]) {
            vi.clearAllMocks()
            const { res, close } = response(200)
            accessLog()(request({ originalUrl: url }), res, vi.fn())
            close()

            expect(log.debug).not.toHaveBeenCalled()
            expect(log.warn).not.toHaveBeenCalled()
            expect(log.error).not.toHaveBeenCalled()
        }
    })

    it('omits ids without a context and bounds the caller', () => {
        const { res, close } = response(200)
        accessLog()(request({ ip: '1'.repeat(400) }), res, vi.fn())
        close()

        const fields = log.debug.mock.calls[0]?.[1] as Record<string, unknown>
        expect(fields).toMatchObject({
            method: 'GET',
            path: '/api/things',
            status: 200,
        })
        expect(fields).not.toHaveProperty('requestId')
        expect(fields).not.toHaveProperty('correlationId')
        expect(typeof fields.caller).toBe('string')
        expect((fields.caller as string).length).toBeLessThanOrEqual(128)
    })

    it('keeps the access-log edge name', () => {
        expect(accessLogEdge().name).toBe('access-log')
    })
})

describe('requestContext', () => {
    it("keeps the caller's x-request-id and echoes it", () => {
        const req = request({}, { 'x-request-id': 'abc' })
        const { raw, res } = response()
        requestContext()(req, res, vi.fn())

        expect(raw.setHeader).toHaveBeenCalledWith('x-request-id', 'abc')
        expect(getInternalErrorRequestContext(req)).toMatchObject({
            requestId: 'abc',
            method: 'GET',
            path: '/api/things',
        })
    })

    it('generates an id when none (or a blank one) was sent', () => {
        const req = request({}, { 'x-request-id': '  ' })
        const { raw, res } = response()
        requestContext()(req, res, vi.fn())

        const id = raw.setHeader.mock.calls[0]?.[1] as string
        expect(id).toMatch(/^[0-9a-f-]{36}$/)
    })
})

describe('ssrAuthRedirect', () => {
    const auth = (impl: () => Promise<{ user?: unknown } | null>) => ({
        api: { getSession: impl },
    })

    it('lets a signed-in request through', async () => {
        const next = vi.fn()
        const { res, raw } = response()
        await ssrAuthRedirect(
            auth(() => Promise.resolve({ user: { id: 'u' } }))
        )(request({ originalUrl: '/manage/x' }), res, next)
        expect(next).toHaveBeenCalledOnce()
        expect(raw.redirect).not.toHaveBeenCalled()
    })

    it('redirects an anonymous request, and one whose session lookup throws', async () => {
        for (const lookup of [
            () => Promise.resolve(null),
            () => Promise.reject(new Error('bad cookie')),
        ]) {
            const next = vi.fn()
            const { res, raw } = response()
            await ssrAuthRedirect(auth(lookup))(
                request({ originalUrl: '/manage/x' }),
                res,
                next
            )
            expect(raw.redirect).toHaveBeenCalledWith('/manage/login')
            expect(next).not.toHaveBeenCalled()
        }
    })

    it('exempts the login page itself, even with a query string', async () => {
        const next = vi.fn()
        const lookup = vi.fn()
        await ssrAuthRedirect(auth(lookup))(
            request({ originalUrl: '/manage/login?next=/manage' }),
            response().res,
            next
        )
        expect(next).toHaveBeenCalledOnce()
        expect(lookup).not.toHaveBeenCalled()
    })
})
