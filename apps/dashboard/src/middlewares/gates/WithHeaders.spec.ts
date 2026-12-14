import { NextRequest, NextResponse } from 'next/server'
import { describe, expect, it } from 'vitest'

import {
    buildHeaderResponse,
    downstreamRequestHeaders,
    PAGE_ONLY_MATCHER,
    withHeaders,
} from './WithHeaders'
import { matcherHandler } from '../utils/matcher/matcher'
import type { NextHandler } from '../utils/stackMiddlewares/stackMiddlewares'

function req(url: string, headers: Record<string, string> = {}): NextRequest {
    return new NextRequest(url, { headers })
}

describe('downstreamRequestHeaders', () => {
    it('clones request headers and stamps x-pathname / x-search', () => {
        const headers = downstreamRequestHeaders(
            req('http://localhost/settings?tab=a&x=1', { 'x-keep': 'yes' })
        )
        expect(headers.get('x-pathname')).toBe('/settings')
        expect(headers.get('x-search')).toBe('?tab=a&x=1')
        expect(headers.get('x-keep')).toBe('yes')
    })

    it('x-search is empty string when there is no query', () => {
        const headers = downstreamRequestHeaders(req('http://localhost/fleet'))
        expect(headers.get('x-search')).toBe('')
        expect(headers.get('x-pathname')).toBe('/fleet')
    })
})

describe('PAGE_ONLY_MATCHER', () => {
    it('matches pages and refuses api/static/metadata paths', () => {
        for (const p of ['/', '/settings', '/fleet/nodes', '/status/acme']) {
            expect(matcherHandler(p, PAGE_ONLY_MATCHER), p).toBe(true)
        }
        for (const p of [
            '/api',
            '/api/auth/get-session',
            '/_next/static/chunk.js',
            '/favicon.ico',
            '/sw.js',
            '/icons/icon-192x192.png',
            '/manifest.webmanifest',
        ]) {
            expect(matcherHandler(p, PAGE_ONLY_MATCHER), p).toBe(false)
        }
    })
})

describe('buildHeaderResponse', () => {
    it('page responses become a fresh next() with downstream headers', () => {
        const inner = NextResponse.next()
        inner.headers.set('x-custom', 'kept')
        const res = buildHeaderResponse(
            req('http://localhost/settings?tab=a'),
            inner
        )
        expect(res.status).toBe(200)
        expect(res.headers.get('x-pathname')).toBe('/settings')
        expect(res.headers.get('x-custom')).toBe('kept')
        // Downstream request headers travel on the internal header Next sets.
        expect(res.headers.get('x-middleware-request-x-pathname')).toBe(
            '/settings'
        )
        expect(res.headers.get('x-middleware-request-x-search')).toBe('?tab=a')
    })

    it('redirect responses are stamped, not rebuilt', () => {
        const inner = NextResponse.redirect(
            new URL('http://localhost/signin'),
            307
        )
        const res = buildHeaderResponse(req('http://localhost/settings'), inner)
        expect(res).toBe(inner)
        expect(res.status).toBe(307)
        expect(res.headers.get('x-pathname')).toBe('/settings')
        expect(res.headers.get('location')).toBe('http://localhost/signin')
    })

    it('rewrite responses are stamped, not rebuilt', () => {
        const inner = NextResponse.next()
        inner.headers.set('x-middleware-rewrite', 'http://localhost/other')
        const res = buildHeaderResponse(req('http://localhost/settings'), inner)
        expect(res).toBe(inner)
        expect(res.headers.get('x-pathname')).toBe('/settings')
    })

    it('api/static responses pass through untouched (SSE safety)', () => {
        for (const p of [
            '/api/live/logs',
            '/_next/static/chunk.js',
            '/sw.js',
        ]) {
            const inner = NextResponse.next()
            const res = buildHeaderResponse(req(`http://localhost${p}`), inner)
            expect(res, p).toBe(inner)
            expect(res.headers.get('x-pathname'), p).toBeNull()
        }
    })

    it('internal x-middleware headers are not copied; set-cookie is preserved', () => {
        const inner = NextResponse.next()
        inner.headers.set('x-middleware-request-x-pathname', '/spoofed')
        inner.headers.set('x-middleware-override-headers', 'spoofed-header')
        inner.headers.append('set-cookie', 'session=abc; Path=/; HttpOnly')
        const res = buildHeaderResponse(req('http://localhost/settings'), inner)
        // The inner response's spoofed internal headers are not copied: the
        // downstream pathname is ours, and Next's own override list (set by
        // NextResponse.next itself) never mentions the spoofed header.
        expect(res.headers.get('x-middleware-request-x-pathname')).toBe(
            '/settings'
        )
        expect(
            res.headers.get('x-middleware-override-headers') ?? ''
        ).not.toContain('spoofed-header')
        const cookies = (
            res.headers as Headers & {
                getSetCookie?: () => string[]
            }
        ).getSetCookie?.() ?? [res.headers.get('set-cookie') ?? '']
        expect(cookies.join(' ')).toContain('session=abc')
    })
})

describe('withHeaders handler', () => {
    const next: NextHandler = () => Promise.resolve(NextResponse.next())

    it('stamps page requests through the factory', async () => {
        const res = await withHeaders(next)(
            req('http://localhost/fleet?view=grid')
        )
        expect(res.headers.get('x-pathname')).toBe('/fleet')
    })

    it('leaves api responses untouched through the factory', async () => {
        const inner = NextResponse.next()
        const handler = withHeaders(() => Promise.resolve(inner))
        const res = await handler(req('http://localhost/api/stream'))
        expect(res).toBe(inner)
        expect(res.headers.get('x-pathname')).toBeNull()
    })
})
