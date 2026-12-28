import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
    createWithAuth,
    decideAuthGate,
    hasSessionCookie,
    resetSessionCheckLogState,
    type ResolvedSessionState,
} from './WithAuth'

function req(url: string, cookie?: string): NextRequest {
    return new NextRequest(url, {
        headers: cookie === undefined ? {} : { cookie },
    })
}

const VALID_COOKIE = 'better-auth.session_token=abc123'

describe('hasSessionCookie', () => {
    it('recognises every Better Auth session cookie name', () => {
        expect(hasSessionCookie('better-auth.session_token=abc')).toBe(true)
        expect(hasSessionCookie('__Secure-better-auth.session_token=abc')).toBe(
            true
        )
        expect(hasSessionCookie('better-auth.session_data=xyz')).toBe(true)
        expect(hasSessionCookie('better-auth.session_token_multi-1=abc')).toBe(
            true
        )
        expect(
            hasSessionCookie('__Secure-better-auth.session_token_multi-9=abc')
        ).toBe(true)
    })

    it('finds the session cookie among unrelated cookies', () => {
        expect(
            hasSessionCookie(
                'theme=dark; better-auth.session_token=abc; other=1'
            )
        ).toBe(true)
    })

    it('rejects absent, empty and unrelated headers', () => {
        expect(hasSessionCookie(null)).toBe(false)
        expect(hasSessionCookie('')).toBe(false)
        expect(hasSessionCookie('theme=dark; locale=en')).toBe(false)
        expect(hasSessionCookie('better-auth.other=abc')).toBe(false)
        expect(hasSessionCookie('xbetter-auth.session_token=abc')).toBe(false)
        expect(hasSessionCookie('better-auth.session_tokenx=abc')).toBe(false)
    })
})

describe('decideAuthGate', () => {
    const publicPaths = [
        '/api/auth/get-session',
        '/signin',
        '/device',
        '/invite/tok',
        '/org-invite/tok',
        '/status',
        '/status/confirm',
        '/status/unsubscribe',
        '/status/acme',
        '/health',
        '/offline',
        '/unavailable',
        '/manifest.webmanifest',
        '/robots.txt',
        '/sitemap.xml',
        '/favicon.ico',
        '/_next/static/chunk.js',
    ]

    it('allows every public path without a cookie', () => {
        for (const p of publicPaths) {
            expect(
                decideAuthGate({
                    pathname: p,
                    hasSessionCookie: false,
                    session: 'not-checked',
                }),
                p
            ).toBe('allow')
        }
    })

    it('protected paths follow cookie + session state', () => {
        const prot = '/settings'
        expect(
            decideAuthGate({
                pathname: prot,
                hasSessionCookie: false,
                session: 'not-checked',
            })
        ).toBe('signin')
        // No cookie wins over any session claim (fail closed).
        expect(
            decideAuthGate({
                pathname: prot,
                hasSessionCookie: false,
                session: 'valid',
            })
        ).toBe('signin')
        expect(
            decideAuthGate({
                pathname: prot,
                hasSessionCookie: true,
                session: 'valid',
            })
        ).toBe('allow')
        expect(
            decideAuthGate({
                pathname: prot,
                hasSessionCookie: true,
                session: 'invalid',
            })
        ).toBe('signin')
        // Transient API failure fails OPEN to the downstream AuthGate.
        expect(
            decideAuthGate({
                pathname: prot,
                hasSessionCookie: true,
                session: 'transient-error',
            })
        ).toBe('allow')
        // not-checked with a cookie fails closed in the pure decision.
        expect(
            decideAuthGate({
                pathname: prot,
                hasSessionCookie: true,
                session: 'not-checked',
            })
        ).toBe('signin')
    })
})

describe('WithAuth handler', () => {
    const terminal = async () => {
        const { NextResponse } = await import('next/server')
        return NextResponse.next()
    }

    beforeEach(() => {
        captured.entries.length = 0
        resetSessionCheckLogState()
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.unstubAllEnvs()
        resetSessionCheckLogState()
    })

    it('lets public paths through without consulting the session checker', async () => {
        const checkSession = vi.fn(
            async (): Promise<ResolvedSessionState> => 'invalid'
        )
        const handler = createWithAuth({ checkSession })(terminal)
        const res = await handler(req('http://localhost/signin'))
        expect(res.status).toBe(200)
        expect(checkSession).not.toHaveBeenCalled()
    })

    it('redirects protected paths without a session cookie to signin (no fetch)', async () => {
        const checkSession = vi.fn(
            async (): Promise<ResolvedSessionState> => 'valid'
        )
        const handler = createWithAuth({ checkSession })(terminal)
        const res = await handler(req('http://localhost/settings?tab=secrets'))
        expect(res.status).toBeGreaterThanOrEqual(300)
        expect(res.status).toBeLessThan(400)
        const location = new URL(res.headers.get('location') ?? '')
        expect(location.pathname).toBe('/signin')
        expect(location.searchParams.get('redirectTo')).toBe(
            '/settings?tab=secrets'
        )
        expect(checkSession).not.toHaveBeenCalled()
    })

    it('allows a protected path when the session is valid', async () => {
        const checkSession = vi.fn(
            async (): Promise<ResolvedSessionState> => 'valid'
        )
        const handler = createWithAuth({ checkSession })(terminal)
        const res = await handler(req('http://localhost/fleet', VALID_COOKIE))
        expect(res.status).toBe(200)
        expect(checkSession).toHaveBeenCalledWith(VALID_COOKIE)
    })

    it('redirects to signin when the session is definitively invalid', async () => {
        const handler = createWithAuth({
            checkSession: async () => 'invalid',
        })(terminal)
        const res = await handler(
            req('http://localhost/fleet/nodes', VALID_COOKIE)
        )
        const location = new URL(res.headers.get('location') ?? '')
        expect(location.pathname).toBe('/signin')
        expect(location.searchParams.get('redirectTo')).toBe('/fleet/nodes')
    })

    it('fails open on transient session errors', async () => {
        const handler = createWithAuth({
            checkSession: async () => 'transient-error',
        })(terminal)
        const res = await handler(req('http://localhost/fleet', VALID_COOKIE))
        expect(res.status).toBe(200)
    })

    it('treats a throwing checker as transient-error (fail open)', async () => {
        const handler = createWithAuth({
            checkSession: async () => {
                throw new Error('network down')
            },
        })(terminal)
        const res = await handler(req('http://localhost/fleet', VALID_COOKIE))
        expect(res.status).toBe(200)
    })

    it('logs invalid session decisions without cookie or header values', async () => {
        const handler = createWithAuth({
            checkSession: async () => 'invalid',
        })(terminal)
        const cookie =
            'better-auth.session_token=cookie-secret-value; theme=dark'
        const res = await handler(
            new NextRequest('http://localhost/settings?token=query-secret', {
                headers: {
                    cookie,
                    authorization: 'Bearer auth-secret-value',
                },
            })
        )
        expect(res.status).toBe(307)
        const decision = captured.entries.find(
            (entry) => entry.message === 'auth gate decision'
        )
        expect(decision?.level).toBe('info')
        expect(decision?.args[0]).toMatchObject({
            pathname: '/settings',
            decision: 'signin',
            session: 'invalid',
        })
        const serialized = JSON.stringify(captured.entries)
        for (const secret of [
            'cookie-secret-value',
            'auth-secret-value',
            'query-secret',
        ]) {
            expect(serialized.includes(secret)).toBe(false)
        }
    })

    it('logs transient session failures at warn and still fails open', async () => {
        const handler = createWithAuth({
            checkSession: async () => {
                throw new TypeError('cookie=cookie-secret-value')
            },
        })(terminal)
        const res = await handler(
            req(
                'http://localhost/fleet',
                'better-auth.session_token=cookie-secret-value'
            )
        )
        expect(res.status).toBe(200)
        const failOpen = captured.entries.find(
            (entry) => entry.message === 'auth gate fail-open'
        )
        expect(failOpen?.level).toBe('warn')
        expect(failOpen?.args[0]).toMatchObject({
            pathname: '/fleet',
            decision: 'allow',
            session: 'transient-error',
            errorName: 'TypeError',
        })
        expect(
            JSON.stringify(captured.entries).includes('cookie-secret-value')
        ).toBe(false)
    })

    it('logs returned transient-error session decisions at warn', async () => {
        const handler = createWithAuth({
            checkSession: async () => 'transient-error',
        })(terminal)
        const res = await handler(req('http://localhost/fleet', VALID_COOKIE))
        expect(res.status).toBe(200)
        expect(
            captured.entries.find(
                (entry) => entry.message === 'auth gate fail-open'
            )?.args[0]
        ).toMatchObject({
            pathname: '/fleet',
            decision: 'allow',
            session: 'transient-error',
            errorName: 'TransientSessionError',
        })
    })

    it('logs transient fetch failures with errorName and never cookie or query secrets', async () => {
        vi.stubEnv('API_URL', 'http://bff:3007')
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                throw new TypeError(
                    'connect ECONNREFUSED (cookie=cookie-secret-value)'
                )
            })
        )
        const handler = createWithAuth()(terminal)
        const res = await handler(
            new NextRequest('http://localhost/fleet?token=query-secret', {
                headers: {
                    cookie: VALID_COOKIE,
                    authorization: 'Bearer auth-secret-value',
                },
            })
        )
        expect(res.status).toBe(200)
        const detail = captured.entries.find(
            (entry) => entry.message === 'session check failed'
        )
        expect(detail?.level).toBe('warn')
        expect(detail?.args[0]).toMatchObject({
            method: 'GET',
            pathname: '/api/auth/get-session',
            session: 'transient-error',
            decision: 'fail-open',
            errorName: 'TypeError',
            errorReason: 'fetch-failed',
        })
        expect(
            captured.entries.some(
                (entry) => entry.message === 'auth gate fail-open'
            )
        ).toBe(true)
        const serialized = JSON.stringify(captured.entries)
        for (const secret of [
            'abc123',
            'cookie-secret-value',
            'auth-secret-value',
            'query-secret',
        ]) {
            expect(serialized.includes(secret)).toBe(false)
        }
    })

    it('logs malformed session JSON with errorName and fails open', async () => {
        vi.stubEnv('API_URL', 'http://bff:3007')
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response('not-json', {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    })
            )
        )
        const handler = createWithAuth()(terminal)
        const res = await handler(req('http://localhost/fleet', VALID_COOKIE))
        expect(res.status).toBe(200)
        const detail = captured.entries.find(
            (entry) => entry.message === 'session check failed'
        )
        expect(detail?.level).toBe('warn')
        expect(detail?.args[0]).toMatchObject({
            method: 'GET',
            pathname: '/api/auth/get-session',
            session: 'transient-error',
            decision: 'fail-open',
            errorName: 'SyntaxError',
            errorReason: 'invalid-json',
            status: 200,
        })
        expect(JSON.stringify(captured.entries)).not.toContain('abc123')
    })

    it('logs a non-ok session status with errorName and status', async () => {
        vi.stubEnv('API_URL', 'http://bff:3007')
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('nope', { status: 503 }))
        )
        const handler = createWithAuth()(terminal)
        const res = await handler(req('http://localhost/fleet', VALID_COOKIE))
        expect(res.status).toBe(200)
        const detail = captured.entries.find(
            (entry) => entry.message === 'session check failed'
        )
        expect(detail?.args[0]).toMatchObject({
            method: 'GET',
            pathname: '/api/auth/get-session',
            session: 'transient-error',
            decision: 'fail-open',
            errorName: 'SessionHttpError',
            errorReason: 'non-ok-status',
            status: 503,
        })
    })

    it('logs repeated session failures at debug after the first warning', async () => {
        vi.stubEnv('API_URL', 'http://bff:3007')
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                throw new TypeError('down')
            })
        )
        const handler = createWithAuth()(terminal)
        await handler(req('http://localhost/fleet', VALID_COOKIE))
        await handler(req('http://localhost/fleet', VALID_COOKIE))
        const warnings = captured.entries.filter(
            (entry) =>
                entry.message === 'session check failed' &&
                entry.level === 'warn'
        )
        const debugs = captured.entries.filter(
            (entry) =>
                entry.message === 'session check failed' &&
                entry.level === 'debug'
        )
        expect(warnings).toHaveLength(1)
        expect(debugs).toHaveLength(1)
    })

    it('logs a missing API base at warn and fails open without fetching', async () => {
        vi.stubEnv('API_URL', '')
        const fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)
        const handler = createWithAuth()(terminal)

        const res = await handler(
            req(
                'http://localhost/fleet?token=query-secret',
                'better-auth.session_token=cookie-secret-value'
            )
        )

        expect(res.status).toBe(200)
        expect(fetchMock).not.toHaveBeenCalled()
        const details = captured.entries.filter(
            (entry) => entry.message === 'session check failed'
        )
        expect(details).toHaveLength(1)
        expect(details[0]?.level).toBe('warn')
        expect(details[0]?.args[0]).toMatchObject({
            method: 'GET',
            pathname: '/api/auth/get-session',
            session: 'transient-error',
            decision: 'fail-open',
            errorName: 'MissingApiBaseUrl',
            errorReason: 'missing-api-base',
        })
        const serialized = JSON.stringify(captured.entries)
        expect(serialized).not.toContain('cookie-secret-value')
        expect(serialized).not.toContain('query-secret')
    })

    it('logs an invalid session URL at warn and fails open without fetching', async () => {
        vi.stubEnv('API_URL', 'http://[invalid')
        const fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)
        const handler = createWithAuth()(terminal)

        const res = await handler(
            new NextRequest(
                'http://localhost/fleet?token=query-secret',
                {
                    headers: {
                        cookie: 'better-auth.session_token=cookie-secret-value',
                        authorization: 'Bearer auth-secret-value',
                    },
                }
            )
        )

        expect(res.status).toBe(200)
        expect(fetchMock).not.toHaveBeenCalled()
        const details = captured.entries.filter(
            (entry) => entry.message === 'session check failed'
        )
        expect(details).toHaveLength(1)
        expect(details[0]?.level).toBe('warn')
        expect(details[0]?.args[0]).toMatchObject({
            method: 'GET',
            pathname: '/api/auth/get-session',
            session: 'transient-error',
            decision: 'fail-open',
            errorName: 'TypeError',
            errorReason: 'invalid-session-url',
        })
        const serialized = JSON.stringify(captured.entries)
        for (const secret of [
            'cookie-secret-value',
            'auth-secret-value',
            'query-secret',
        ]) {
            expect(serialized.includes(secret)).toBe(false)
        }
    })

    it('logs missing-cookie redirects without cookie values and skips public paths', async () => {
        const handler = createWithAuth({
            checkSession: async () => 'valid',
        })(terminal)
        const res = await handler(
            new NextRequest('http://localhost/settings?token=query-secret')
        )
        expect(res.status).toBe(307)
        expect(
            captured.entries.find(
                (entry) => entry.message === 'auth gate decision'
            )?.args[0]
        ).toMatchObject({
            pathname: '/settings',
            decision: 'signin',
            session: 'not-checked',
            errorName: 'MissingSessionCookie',
        })
        expect(
            JSON.stringify(captured.entries).includes('query-secret')
        ).toBe(false)

        captured.entries.length = 0
        await handler(req('http://localhost/signin'))
        expect(captured.entries).toHaveLength(0)
    })
})
