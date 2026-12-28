import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SETUP_CLAIM_COOKIE, SETUP_CLAIM_HEADER } from '../claim/claim'
import {
    buildUpstreamUrl,
    downstreamHeaders,
    forward,
    resetForwardLogState,
    upstreamHeaders,
} from './forward'

const TOKEN = 'test-claim-token-0123456789'

function clockFrom(start = 1_000) {
    let value = start
    return {
        now: () => value,
        advance: (ms: number) => {
            value += ms
        },
    }
}

describe('buildUpstreamUrl', () => {
    it('joins the base and the original path and query without doubling slashes', () => {
        expect(
            buildUpstreamUrl('http://orch:3100/', '/setup/state', '?a=1').href
        ).toBe('http://orch:3100/setup/state?a=1')
    })
})

describe('upstreamHeaders', () => {
    it('drops hop-by-hop headers and the Host, keeps the rest', () => {
        const headers = upstreamHeaders(
            new Headers({
                host: 'setup.deployer.localhost',
                connection: 'keep-alive',
                'content-length': '12',
                'content-type': 'application/json',
                cookie: 'a=1',
                origin: 'http://setup.deployer.localhost',
            }),
            undefined
        )
        expect(headers.has('host')).toBe(false)
        expect(headers.has('connection')).toBe(false)
        expect(headers.has('content-length')).toBe(false)
        expect(headers.get('content-type')).toBe('application/json')
        expect(headers.get('cookie')).toBe('a=1')
        expect(headers.get('origin')).toBe('http://setup.deployer.localhost')
        expect(headers.get('accept-encoding')).toBe('identity')
    })

    it('turns the claim cookie into the header the orchestrator reads', () => {
        const headers = upstreamHeaders(
            new Headers({ cookie: `${SETUP_CLAIM_COOKIE}=${TOKEN}` }),
            TOKEN
        )
        expect(headers.get(SETUP_CLAIM_HEADER)).toBe(TOKEN)
    })

    it('never forwards a claim cookie that is not the token', () => {
        const headers = upstreamHeaders(
            new Headers({ cookie: `${SETUP_CLAIM_COOKIE}=forged` }),
            TOKEN
        )
        expect(headers.has(SETUP_CLAIM_HEADER)).toBe(false)
    })

    it('leaves a header the caller sent on its own', () => {
        const headers = upstreamHeaders(
            new Headers({ [SETUP_CLAIM_HEADER]: 'caller-value' }),
            TOKEN
        )
        expect(headers.get(SETUP_CLAIM_HEADER)).toBe('caller-value')
    })

    it('adds nothing when the app has no token to compare against', () => {
        const headers = upstreamHeaders(
            new Headers({ cookie: `${SETUP_CLAIM_COOKIE}=${TOKEN}` }),
            undefined
        )
        expect(headers.has(SETUP_CLAIM_HEADER)).toBe(false)
    })
})

describe('forward outcome logging', () => {
    beforeEach(() => {
        resetForwardLogState()
    })

    afterEach(() => {
        vi.restoreAllMocks()
        resetForwardLogState()
    })

    it('warns on upstream 4xx/5xx with method/path/status/duration and no query', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const clock = clockFrom(1_000)
        let status = 409
        vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
            clock.advance(12)
            return Promise.resolve(new Response(null, { status }))
        })

        for (const nextStatus of [409, 500]) {
            status = nextStatus
            const request = new Request(
                `http://setup.localhost/setup/trigger?claim=${TOKEN}`,
                { method: 'POST', body: '{}' }
            )
            const response = await forward(
                request,
                new URL(`http://orch:3100/setup/trigger?claim=${TOKEN}`),
                {
                    unreachable: () => 'unreachable',
                    claimToken: TOKEN,
                    now: clock.now,
                }
            )
            expect(response.status).toBe(nextStatus)
        }

        expect(warn).toHaveBeenCalledTimes(2)
        expect(info).not.toHaveBeenCalled()
        for (const [index, call] of warn.mock.calls.entries()) {
            const line = String(call[0])
            expect(line).toContain('[setup] upstream')
            expect(line).toContain('method=POST')
            expect(line).toContain('path=/setup/trigger')
            expect(line).toContain(`status=${String(index === 0 ? 409 : 500)}`)
            expect(line).toContain('durationMs=12')
            expect(line).not.toContain(TOKEN)
            expect(line).not.toContain('claim=')
            expect(line).not.toContain('?')
        }
    })

    it('logs aborted requests as 499 info with method/path/duration and no query', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const clock = clockFrom(2_000)
        const controller = new AbortController()
        vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
            controller.abort()
            clock.advance(5)
            return Promise.reject(new DOMException('Aborted', 'AbortError'))
        })
        const request = new Request(
            `http://setup.localhost/setup/stream?claim=${TOKEN}`,
            { signal: controller.signal }
        )

        const response = await forward(
            request,
            new URL(`http://orch:3100/setup/stream?claim=${TOKEN}`),
            { unreachable: () => 'unreachable', now: clock.now }
        )

        expect(response.status).toBe(499)
        expect(warn).not.toHaveBeenCalled()
        expect(info).toHaveBeenCalledTimes(1)
        const line = String(info.mock.calls[0]?.[0])
        expect(line).toContain('[setup] upstream aborted')
        expect(line).toContain('method=GET')
        expect(line).toContain('path=/setup/stream')
        expect(line).toContain('status=499')
        expect(line).toContain('durationMs=5')
        expect(line).not.toContain(TOKEN)
        expect(line).not.toContain('claim=')
    })

    it('warns structured unreachable outcome without leaking a query token', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const clock = clockFrom(3_000)
        vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
            clock.advance(7)
            return Promise.reject(
                new Error(
                    `connect ECONNREFUSED http://orch:3100/setup/trigger?claim=${TOKEN}`
                )
            )
        })
        const request = new Request(
            `http://setup.localhost/setup/trigger?claim=${TOKEN}`,
            { method: 'POST', body: '{}' }
        )

        const response = await forward(
            request,
            new URL(`http://orch:3100/setup/trigger?claim=${TOKEN}`),
            {
                unreachable: (host) => `not reachable ${host}`,
                now: clock.now,
            }
        )

        expect(response.status).toBe(503)
        expect(info).not.toHaveBeenCalled()
        expect(warn).toHaveBeenCalledTimes(1)
        const line = String(warn.mock.calls[0]?.[0])
        expect(line).toContain('[setup] upstream unreachable')
        expect(line).toContain('host=orch:3100')
        expect(line).toContain('method=POST')
        expect(line).toContain('path=/setup/trigger')
        expect(line).toContain('status=503')
        expect(line).toContain('durationMs=7')
        expect(line).not.toContain(TOKEN)
        expect(line).not.toContain('claim=')
    })

    it('logs 3xx success at info', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const clock = clockFrom(4_000)
        vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
            clock.advance(3)
            return Promise.resolve(new Response(null, { status: 302 }))
        })

        const response = await forward(
            new Request('http://setup.localhost/setup/state'),
            new URL('http://orch:3100/setup/state'),
            { unreachable: () => 'unreachable', now: clock.now }
        )

        expect(response.status).toBe(302)
        expect(warn).not.toHaveBeenCalled()
        expect(info).toHaveBeenCalledTimes(1)
        const line = String(info.mock.calls[0]?.[0])
        expect(line).toContain('[setup] upstream')
        expect(line).toContain('method=GET')
        expect(line).toContain('path=/setup/state')
        expect(line).toContain('status=302')
        expect(line).toContain('durationMs=3')
    })

    it('rate-limits repeated health polls and summarizes suppressed count', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const clock = clockFrom(0)
        vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
            Promise.resolve(new Response(null, { status: 200 }))
        )
        const call = () =>
            forward(
                new Request('http://setup.localhost/setup/health'),
                new URL('http://orch:3100/setup/health'),
                { unreachable: () => 'unreachable', now: clock.now }
            )

        await call()
        expect(info).toHaveBeenCalledTimes(1)

        for (const at of [
            3_000, 6_000, 9_000, 12_000, 15_000, 18_000, 21_000, 24_000, 27_000,
        ]) {
            clock.advance(at - clock.now())
            await call()
        }
        expect(info).toHaveBeenCalledTimes(1)

        clock.advance(30_000 - clock.now())
        await call()
        expect(info).toHaveBeenCalledTimes(3)
        expect(warn).not.toHaveBeenCalled()

        const summary = String(info.mock.calls[1]?.[0])
        expect(summary).toContain('[setup] upstream suppressed')
        expect(summary).toContain('method=GET')
        expect(summary).toContain('path=/setup/health')
        expect(summary).toContain('status=200')
        expect(summary).toContain('suppressed=9')
        expect(summary).toContain('windowMs=30000')
        const next = String(info.mock.calls[2]?.[0])
        expect(next).toContain('[setup] upstream')
        expect(next).toContain('path=/setup/health')
        expect(next).toContain('status=200')

        clock.advance(3_000)
        await call()
        expect(info).toHaveBeenCalledTimes(3)
    })

    it('logs repeated health 503 waits once across GET and HEAD at info', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const clock = clockFrom(5_000)
        vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
            clock.advance(11)
            return Promise.resolve(new Response(null, { status: 503 }))
        })
        const call = (method: string) =>
            forward(
                new Request('http://setup.localhost/setup/health', { method }),
                new URL('http://orch:3100/setup/health'),
                { unreachable: () => 'unreachable', now: clock.now }
            )

        await call('GET')
        expect(warn).not.toHaveBeenCalled()
        expect(info).toHaveBeenCalledTimes(1)
        const line = String(info.mock.calls[0]?.[0])
        expect(line).toContain('[setup] upstream')
        expect(line).toContain('method=GET')
        expect(line).toContain('path=/setup/health')
        expect(line).toContain('status=503')
        expect(line).toContain('durationMs=11')
        expect(line).toContain('gate=waiting')

        clock.advance(31_000)
        await call('HEAD')
        clock.advance(31_000)
        await call('GET')
        expect(warn).not.toHaveBeenCalled()
        expect(info).toHaveBeenCalledTimes(1)
    })

    it('flushes suppressed health 503 summary and logs ready on 200', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const clock = clockFrom(6_000)
        let status = 503
        vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
            clock.advance(4)
            return Promise.resolve(new Response(null, { status }))
        })
        const call = () =>
            forward(
                new Request('http://setup.localhost/setup/health'),
                new URL('http://orch:3100/setup/health'),
                { unreachable: () => 'unreachable', now: clock.now }
            )

        await call()
        clock.advance(31_000)
        await call()
        clock.advance(31_000)
        await call()
        clock.advance(31_000)
        status = 200
        await call()

        expect(warn).not.toHaveBeenCalled()
        expect(info).toHaveBeenCalledTimes(3)
        const waiting = String(info.mock.calls[0]?.[0])
        expect(waiting).toContain('status=503')
        expect(waiting).toContain('gate=waiting')
        const summary = String(info.mock.calls[1]?.[0])
        expect(summary).toContain('[setup] upstream suppressed')
        expect(summary).toContain('path=/setup/health')
        expect(summary).toContain('status=503')
        expect(summary).toContain('suppressed=2')
        const ready = String(info.mock.calls[2]?.[0])
        expect(ready).toContain('[setup] upstream')
        expect(ready).toContain('path=/setup/health')
        expect(ready).toContain('status=200')
        expect(ready).toContain('durationMs=4')
        expect(ready).toContain('gate=ready')
    })

    it('warns every non-health 503 and 500 request', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const clock = clockFrom(7_000)
        let status = 503
        vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
            clock.advance(9)
            return Promise.resolve(new Response(null, { status }))
        })
        const call = () =>
            forward(
                new Request('http://setup.localhost/setup/trigger', {
                    method: 'POST',
                    body: '{}',
                }),
                new URL('http://orch:3100/setup/trigger'),
                { unreachable: () => 'unreachable', now: clock.now }
            )

        await call()
        clock.advance(3_000)
        await call()
        status = 500
        await call()

        expect(info).not.toHaveBeenCalled()
        expect(warn).toHaveBeenCalledTimes(3)
        expect(String(warn.mock.calls[0]?.[0])).toContain('status=503')
        expect(String(warn.mock.calls[1]?.[0])).toContain('status=503')
        expect(String(warn.mock.calls[2]?.[0])).toContain('status=500')
        for (const loggedCall of warn.mock.calls) {
            const line = String(loggedCall[0])
            expect(line).toContain('[setup] upstream')
            expect(line).toContain('method=POST')
            expect(line).toContain('path=/setup/trigger')
            expect(line).toContain('durationMs=9')
        }
    })

    it('flushes suppressed summary on health status change without warning', async () => {
        const info = vi.spyOn(console, 'info').mockImplementation(() => {})
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const clock = clockFrom(0)
        const statuses = [200, 200, 503]
        vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
            const status = statuses.shift() ?? 503
            return Promise.resolve(new Response(null, { status }))
        })
        const call = () =>
            forward(
                new Request('http://setup.localhost/setup/health'),
                new URL('http://orch:3100/setup/health'),
                { unreachable: () => 'unreachable', now: clock.now }
            )

        await call()
        clock.advance(3_000)
        await call()
        clock.advance(3_000)
        await call()

        expect(warn).not.toHaveBeenCalled()
        expect(info).toHaveBeenCalledTimes(3)
        const ready = String(info.mock.calls[0]?.[0])
        expect(ready).toContain('[setup] upstream')
        expect(ready).toContain('path=/setup/health')
        expect(ready).toContain('status=200')
        expect(ready).toContain('gate=ready')
        const summary = String(info.mock.calls[1]?.[0])
        expect(summary).toContain('[setup] upstream suppressed')
        expect(summary).toContain('suppressed=1')
        const waiting = String(info.mock.calls[2]?.[0])
        expect(waiting).toContain('[setup] upstream')
        expect(waiting).toContain('status=503')
        expect(waiting).toContain('path=/setup/health')
        expect(waiting).toContain('gate=waiting')
    })
})

describe('downstreamHeaders', () => {
    it('keeps every Set-Cookie and drops the stale length and encoding', () => {
        const upstream = new Headers({
            'content-type': 'application/json',
            'content-length': '99',
            'content-encoding': 'gzip',
        })
        upstream.append('set-cookie', 'a=1; Path=/')
        upstream.append('set-cookie', 'b=2; Path=/')
        const headers = downstreamHeaders(upstream)
        expect(headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/'])
        expect(headers.has('content-length')).toBe(false)
        expect(headers.has('content-encoding')).toBe(false)
        expect(headers.get('content-type')).toBe('application/json')
    })

    it('marks an event stream as unbufferable', () => {
        const headers = downstreamHeaders(
            new Headers({ 'content-type': 'text/event-stream' })
        )
        expect(headers.get('cache-control')).toBe('no-cache, no-transform')
        expect(headers.get('x-accel-buffering')).toBe('no')
    })
})
