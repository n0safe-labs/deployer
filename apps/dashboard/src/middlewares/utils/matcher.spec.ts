import { describe, expect, it } from 'vitest'

import {
    isApiPath,
    isAtOrUnder,
    isPublicPath,
    isStaticOrApiPath,
    matcherHandler,
    matchesAny,
} from './matcher'

describe('matcherHandler — primitive matchers', () => {
    it('string matches the exact pathname only', () => {
        expect(matcherHandler('/settings', '/settings')).toBe(true)
        expect(matcherHandler('/settings/x', '/settings')).toBe(false)
        expect(matcherHandler('/settings', '/settings/x')).toBe(false)
        expect(matcherHandler('/', '/')).toBe(true)
        expect(matcherHandler('/fleet', '/')).toBe(false)
    })

    it('RegExp tests the pathname', () => {
        expect(matcherHandler('/fleet/nodes', /^\/fleet(\/|$)/)).toBe(true)
        expect(matcherHandler('/fleetx', /^\/fleet(\/|$)/)).toBe(false)
    })

    it('boolean matches itself', () => {
        expect(matcherHandler('/anything', true)).toBe(true)
        expect(matcherHandler('/anything', false)).toBe(false)
    })

    it('function predicate is called with the pathname', () => {
        const pred = (p: string) => p.endsWith('/settings')
        expect(matcherHandler('/org/settings', pred)).toBe(true)
        expect(matcherHandler('/fleet', pred)).toBe(false)
    })

    it('array is an OR of its entries (empty array matches nothing)', () => {
        expect(matcherHandler('/b', ['/a', '/b'])).toBe(true)
        expect(matcherHandler('/c', ['/a', '/b'])).toBe(false)
        expect(matcherHandler('/a', [])).toBe(false)
        expect(matchesAny('/b', ['/a', '/b'])).toBe(true)
        expect(matchesAny('/c', ['/a', '/b'])).toBe(false)
    })
})

describe('matcherHandler — conditions', () => {
    it('and requires every entry (absent and = true)', () => {
        const m = { and: [/^\/settings/, { not: /\/secrets$/ }] }
        expect(matcherHandler('/settings/company', m)).toBe(true)
        expect(matcherHandler('/settings/secrets', m)).toBe(false)
        expect(matcherHandler('/fleet', m)).toBe(false)
        expect(matcherHandler('/fleet', {})).toBe(true)
    })

    it('or requires some entry (absent or = true, empty or = false)', () => {
        expect(matcherHandler('/b', { or: ['/a', '/b'] })).toBe(true)
        expect(matcherHandler('/c', { or: ['/a', '/b'] })).toBe(false)
        expect(matcherHandler('/a', { or: [] })).toBe(false)
        expect(matcherHandler('/a', { and: ['/a'] })).toBe(true)
    })

    it('not negates a single matcher', () => {
        expect(matcherHandler('/fleet', { not: /^\/api(\/|$)/ })).toBe(true)
        expect(matcherHandler('/api/x', { not: /^\/api(\/|$)/ })).toBe(false)
        expect(matcherHandler('/x', { not: '/x' })).toBe(false)
    })

    it('not with an array is NAND — passes unless ALL entries match', () => {
        const m = { not: [/^\/a/, /b$/] }
        // Only one entry matches -> NAND passes.
        expect(matcherHandler('/abc', m)).toBe(true)
        expect(matcherHandler('/ax', m)).toBe(true)
        expect(matcherHandler('/xb', m)).toBe(true)
        // Both entries match -> NAND fails.
        expect(matcherHandler('/ab', m)).toBe(false)
        // Neither matches -> passes.
        expect(matcherHandler('/zz', m)).toBe(true)
    })

    it('combines and/or/not', () => {
        const m = {
            and: [
                { or: ['/fleet', '/settings'] },
                { not: '/settings/secrets' },
            ],
        }
        expect(matcherHandler('/fleet', m)).toBe(true)
        expect(matcherHandler('/settings', m)).toBe(true)
        expect(matcherHandler('/settings/secrets', m)).toBe(false)
        expect(matcherHandler('/other', m)).toBe(false)
    })
})

describe('path presets', () => {
    it('isAtOrUnder is segment-aware', () => {
        expect(isAtOrUnder('/api', '/api')).toBe(true)
        expect(isAtOrUnder('/api/auth', '/api')).toBe(true)
        expect(isAtOrUnder('/apiserver', '/api')).toBe(false)
        expect(isApiPath('/api')).toBe(true)
        expect(isApiPath('/api/v1')).toBe(true)
        expect(isApiPath('/apix')).toBe(false)
    })

    it('isStaticOrApiPath covers api, _next, icons and metadata files', () => {
        const statik = [
            '/api',
            '/api/auth/get-session',
            '/_next/static/chunk.js',
            '/_next/image/x.png',
            '/favicon.ico',
            '/icon.svg',
            '/apple-icon.png',
            '/sw.js',
            '/icons/icon-192x192.png',
            '/manifest.webmanifest',
            '/robots.txt',
            '/sitemap.xml',
            '/opengraph-image',
            '/opengraph-image.png',
        ]
        for (const p of statik) expect(isStaticOrApiPath(p), p).toBe(true)

        const pages = ['/', '/settings', '/fleet/nodes', '/status/acme']
        for (const p of pages) expect(isStaticOrApiPath(p), p).toBe(false)
    })

    it('a dotted dynamic segment is not reclassified as static', () => {
        expect(isStaticOrApiPath('/services/my.service')).toBe(false)
        expect(isPublicPath('/services/my.service')).toBe(false)
    })

    it('isPublicPath allows the whole public allowlist', () => {
        const pub = [
            '/api',
            '/api/auth/get-session',
            '/signin',
            '/device',
            '/invite',
            '/invite/token-1',
            '/org-invite',
            '/org-invite/token-1',
            '/status',
            '/status/confirm',
            '/status/unsubscribe',
            '/status/acme',
            '/health',
            '/offline',
            '/unavailable',
            '/favicon.ico',
            '/icon.svg',
            '/apple-icon.png',
            '/sw.js',
            '/icons/icon-512x512.png',
            '/manifest.webmanifest',
            '/robots.txt',
            '/sitemap.xml',
            '/opengraph-image',
            '/_next/static/x.js',
        ]
        for (const p of pub) expect(isPublicPath(p), p).toBe(true)
    })

    it('isPublicPath protects the (app) pages and lookalikes', () => {
        const prot = [
            '/',
            '/access',
            '/services',
            '/settings',
            '/settings/secrets',
            '/fleet',
            '/invited',
            '/statuses',
            '/org-invites',
            '/signins',
            '/healthz',
            '/offline-x',
        ]
        for (const p of prot) expect(isPublicPath(p), p).toBe(false)
    })
})
