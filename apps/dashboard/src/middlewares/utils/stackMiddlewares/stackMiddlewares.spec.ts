import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({
    error: [] as unknown[][],
    failNext: false,
}))

vi.mock('@/lib/system/logger', () => ({
    logger: {
        error: (...a: unknown[]) => {
            if (calls.failNext) {
                calls.failNext = false
                throw new Error('logger failed')
            }
            calls.error.push(a)
        },
    },
}))

import { NextRequest, NextResponse } from 'next/server'

import type { MiddlewareFactory, NextHandler } from './stackMiddlewares'
import { stackMiddlewares } from './stackMiddlewares'

function req(url: string): NextRequest {
    return new NextRequest(url)
}

function tracer(
    name: string,
    trace: string[],
    behaviour: 'pass' | 'stop' = 'pass'
): MiddlewareFactory {
    return (next: NextHandler): NextHandler =>
        async (r, ctx) => {
            trace.push(`in:${name}`)
            if (behaviour === 'stop') {
                trace.push(`stop:${name}`)
                return NextResponse.json({ stoppedBy: name })
            }
            const res = await next(r, ctx)
            trace.push(`out:${name}`)
            return res
        }
}

describe('stackMiddlewares', () => {
    beforeEach(() => {
        calls.error.length = 0
        calls.failNext = false
    })

    it('runs outer→inner in registration order and unwinds back out', async () => {
        const trace: string[] = []
        const handler = stackMiddlewares([
            tracer('first', trace),
            tracer('second', trace),
            tracer('third', trace),
        ])

        const res = await handler(req('http://localhost/settings'))

        expect(trace).toEqual([
            'in:first',
            'in:second',
            'in:third',
            'out:third',
            'out:second',
            'out:first',
        ])
        // Terminal handler: NextResponse.next() and not a rewrite header.
        expect(res.status).toBe(200)
        expect(res.headers.get('x-middleware-rewrite')).toBeNull()
    })

    it('a layer that does not call next short-circuits the inner layers', async () => {
        const trace: string[] = []
        const handler = stackMiddlewares([
            tracer('outer', trace),
            tracer('blocker', trace, 'stop'),
            tracer('inner', trace),
        ])

        const res = await handler(req('http://localhost/settings'))

        expect(trace).toEqual([
            'in:outer',
            'in:blocker',
            'stop:blocker',
            'out:outer',
        ])
        await expect(res.json()).resolves.toEqual({ stoppedBy: 'blocker' })
    })

    it('a matcher miss skips the layer straight to next', async () => {
        const trace: string[] = []
        const handler = stackMiddlewares([
            {
                default: tracer('pages-only', trace),
                matcher: '/settings',
                config: { name: 'pages-only' },
            },
            tracer('always', trace),
        ])

        await handler(req('http://localhost/fleet'))
        expect(trace).toEqual(['in:always', 'out:always'])

        trace.length = 0
        await handler(req('http://localhost/settings'))
        expect(trace).toEqual([
            'in:pages-only',
            'in:always',
            'out:always',
            'out:pages-only',
        ])
    })

    it('bare factories are unconditional', async () => {
        const trace: string[] = []
        const handler = stackMiddlewares([tracer('bare', trace)])
        await handler(req('http://localhost/anything/at/all'))
        expect(trace).toEqual(['in:bare', 'out:bare'])
    })

    it('a throwing layer becomes a 500 Internal Server Error response', async () => {
        const boom: MiddlewareFactory = () => () =>
            Promise.reject(new Error('kaboom (cookie: secret-should-not-leak)'))
        const handler = stackMiddlewares([boom])
        const res = await handler(req('http://localhost/settings'))

        expect(res.status).toBe(500)
        await expect(res.text()).resolves.toBe('Internal Server Error')
    })

    it('a throw in an inner layer does not escape the outer handler', async () => {
        const trace: string[] = []
        const boom: MiddlewareFactory = () => () =>
            Promise.reject(new Error('inner kaboom'))
        const handler = stackMiddlewares([tracer('outer', trace), boom])
        const res = await handler(req('http://localhost/settings'))
        expect(res.status).toBe(500)
    })

    it('logs a throwing layer with layer index only, never request secrets', async () => {
        const cookieSecret = 'cookie-secret-should-not-leak'
        const authSecret = 'auth-secret-should-not-leak'
        const querySecret = 'query-secret-should-not-leak'
        const boom: MiddlewareFactory = () => () =>
            Promise.reject(new Error('boom-layer'))
        const handler = stackMiddlewares([boom])
        const request = new NextRequest(
            `http://localhost/settings?token=${querySecret}`,
            {
                headers: {
                    cookie: `session=${cookieSecret}`,
                    authorization: `Bearer ${authSecret}`,
                    'x-request-id': '  layer-corr  ',
                },
            }
        )

        const res = await handler(request)

        expect(res.status).toBe(500)
        expect(calls.error).toHaveLength(1)
        expect(JSON.stringify(calls.error).includes(cookieSecret)).toBe(false)
        expect(JSON.stringify(calls.error).includes(authSecret)).toBe(false)
        expect(JSON.stringify(calls.error).includes(querySecret)).toBe(false)
        const [message, data] = calls.error[0] as [
            string,
            Record<string, unknown>,
        ]
        expect(message).toBe('middleware layer failed')
        expect(data).toMatchObject({
            layer: 0,
            pathname: '/settings',
            method: 'GET',
            status: 500,
            correlationId: 'layer-corr',
            decision: 'error',
            errorName: 'Error',
            errorMessage: 'boom-layer',
        })
        expect(data).not.toHaveProperty('stack')
        expect(data).not.toHaveProperty('err')
    })

    it('logs outer stack failures with request fields and correlation id', async () => {
        const cookieSecret = 'cookie-secret-should-not-leak'
        const querySecret = 'query-secret-should-not-leak'
        const boom: MiddlewareFactory = () => () =>
            Promise.reject(new Error('layer kaboom'))
        const handler = stackMiddlewares([boom])
        calls.failNext = true
        const request = new NextRequest(
            `http://localhost/settings?token=${querySecret}`,
            {
                method: 'POST',
                headers: {
                    cookie: `session=${cookieSecret}`,
                    'x-request-id': 'outer-corr',
                },
            }
        )

        const res = await handler(request)

        expect(res.status).toBe(500)
        expect(calls.error).toHaveLength(1)
        const [message, data] = calls.error[0] as [
            string,
            Record<string, unknown>,
        ]
        expect(message).toBe('middleware stack failed')
        expect(data).toMatchObject({
            pathname: '/settings',
            method: 'POST',
            status: 500,
            correlationId: 'outer-corr',
            errorName: 'Error',
            errorMessage: 'logger failed',
        })
        const serialized = JSON.stringify(calls.error)
        expect(serialized.includes(cookieSecret)).toBe(false)
        expect(serialized.includes(querySecret)).toBe(false)
    })

    it('empty stack resolves to NextResponse.next()', async () => {
        const handler = stackMiddlewares([])
        const res = await handler(req('http://localhost/'))
        expect(res.status).toBe(200)
    })
})
