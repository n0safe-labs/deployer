import { NextRequest, NextResponse } from 'next/server'
import { describe, expect, it } from 'vitest'

import {
    createLegacyRedirects,
    LEGACY_REDIRECTS,
    legacyTargetFor,
    type LegacyRedirect,
} from './WithLegacyRedirects'

/**
 * Synthetic table only — the shipped `LEGACY_REDIRECTS` is empty and must
 * never be seeded with archived targets. Chain entries exist to prove the
 * one-hop rule: `/chain` -> `/old` must NOT be re-processed into `/new`.
 */
const TABLE: readonly LegacyRedirect[] = [
    { from: '/old', to: '/new' },
    { from: '/chain', to: '/old' },
    { from: '/with-query', to: '/new?fixed=1' },
    {
        pattern: /^\/legacy\/(.+)$/,
        to: (m) => `/modern/${m[1] ?? ''}`,
    },
]

describe('legacyTargetFor (pure)', () => {
    it('exact entries match exactly', () => {
        expect(legacyTargetFor('/old', TABLE)).toBe('/new')
        expect(legacyTargetFor('/old/sub', TABLE)).toBeUndefined()
        expect(legacyTargetFor('/unknown', TABLE)).toBeUndefined()
    })

    it('exact entries win over patterns regardless of order', () => {
        const table: readonly LegacyRedirect[] = [
            { pattern: /^\/x.*$/, to: () => '/pattern' },
            { from: '/x-exact', to: '/exact' },
        ]
        expect(legacyTargetFor('/x-exact', table)).toBe('/exact')
        expect(legacyTargetFor('/x-other', table)).toBe('/pattern')
    })

    it('patterns receive the match array and the pathname', () => {
        expect(legacyTargetFor('/legacy/abc', TABLE)).toBe('/modern/abc')
    })

    it('the shipped default table is empty', () => {
        expect(LEGACY_REDIRECTS).toEqual([])
        expect(legacyTargetFor('/dashboard/anything', LEGACY_REDIRECTS)).toBe(
            undefined
        )
        expect(legacyTargetFor('/auth/login', LEGACY_REDIRECTS)).toBe(undefined)
    })
})

describe('createLegacyRedirects handler', () => {
    const terminal = (): Promise<NextResponse> =>
        Promise.resolve(NextResponse.next())

    it('308-redirects exact hits and preserves the original query', async () => {
        const handler = createLegacyRedirects(TABLE)(terminal)
        const res = await handler(
            new NextRequest('http://localhost/old?a=1&b=2')
        )
        expect(res.status).toBe(308)
        expect(res.headers.get('location')).toBe('http://localhost/new?a=1&b=2')
    })

    it('308-redirects pattern hits', async () => {
        const handler = createLegacyRedirects(TABLE)(terminal)
        const res = await handler(
            new NextRequest('http://localhost/legacy/widgets')
        )
        expect(res.status).toBe(308)
        expect(res.headers.get('location')).toBe(
            'http://localhost/modern/widgets'
        )
    })

    it('drops the original query when the target carries its own ?', async () => {
        const handler = createLegacyRedirects(TABLE)(terminal)
        const res = await handler(
            new NextRequest('http://localhost/with-query?orig=1')
        )
        expect(res.status).toBe(308)
        expect(res.headers.get('location')).toBe('http://localhost/new?fixed=1')
    })

    it('is one-hop: a target that matches another entry is not re-processed', async () => {
        const handler = createLegacyRedirects(TABLE)(terminal)
        const res = await handler(new NextRequest('http://localhost/chain'))
        expect(res.status).toBe(308)
        // /chain -> /old (NOT /new, even though /old -> /new is in the table).
        expect(res.headers.get('location')).toBe('http://localhost/old')
    })

    it('misses pass through to next', async () => {
        const handler = createLegacyRedirects(TABLE)(terminal)
        const res = await handler(new NextRequest('http://localhost/settings'))
        expect(res.status).toBe(200)
        expect(res.headers.get('location')).toBeNull()
    })

    it('the empty default table passes everything through', async () => {
        const handler = createLegacyRedirects(LEGACY_REDIRECTS)(terminal)
        const res = await handler(
            new NextRequest('http://localhost/dashboard/home')
        )
        expect(res.status).toBe(200)
    })
})
