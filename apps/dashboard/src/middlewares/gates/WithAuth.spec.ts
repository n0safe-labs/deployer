import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'

import {
    createWithAuth,
    decideAuthGate,
    hasSessionCookie,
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

    it('lets public paths through without consulting the session checker', async () => {
        const checkSession = vi.fn((): Promise<ResolvedSessionState> =>
            Promise.resolve<ResolvedSessionState>('invalid')
        )
        const handler = createWithAuth({ checkSession })(terminal)
        const res = await handler(req('http://localhost/signin'))
        expect(res.status).toBe(200)
        expect(checkSession).not.toHaveBeenCalled()
    })

    it('redirects protected paths without a session cookie to signin (no fetch)', async () => {
        const checkSession = vi.fn((): Promise<ResolvedSessionState> =>
            Promise.resolve<ResolvedSessionState>('valid')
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
        const checkSession = vi.fn((): Promise<ResolvedSessionState> =>
            Promise.resolve<ResolvedSessionState>('valid')
        )
        const handler = createWithAuth({ checkSession })(terminal)
        const res = await handler(req('http://localhost/fleet', VALID_COOKIE))
        expect(res.status).toBe(200)
        expect(checkSession).toHaveBeenCalledWith(VALID_COOKIE)
    })

    it('redirects to signin when the session is definitively invalid', async () => {
        const handler = createWithAuth({
            checkSession: (): Promise<ResolvedSessionState> =>
                Promise.resolve<ResolvedSessionState>('invalid'),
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
            checkSession: (): Promise<ResolvedSessionState> =>
                Promise.resolve<ResolvedSessionState>('transient-error'),
        })(terminal)
        const res = await handler(req('http://localhost/fleet', VALID_COOKIE))
        expect(res.status).toBe(200)
    })

    it('treats a throwing checker as transient-error (fail open)', async () => {
        const handler = createWithAuth({
            checkSession: () => Promise.reject(new Error('network down')),
        })(terminal)
        const res = await handler(req('http://localhost/fleet', VALID_COOKIE))
        expect(res.status).toBe(200)
    })
})
