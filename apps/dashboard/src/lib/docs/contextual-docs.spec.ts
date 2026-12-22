import { describe, expect, it } from 'vitest'

import {
    DOCS_BY_SURFACE,
    docsPathForPathname,
    docsPathForSurface,
    docsSurfaceForPathname,
    normalizeDocsBaseUrl,
    normalizeDocsPath,
    resolveContextualDocs,
    resolveDocsHomeHref,
    resolveDocsHref,
} from './contextual-docs'

const BASE = 'https://docs.example.com'

describe('contextual docs route mapping', () => {
    it('maps named dashboard surfaces to portal paths', () => {
        expect(docsSurfaceForPathname('/')).toBe('board')
        expect(docsPathForSurface('board')).toBe(
            '/docs/getting-started/your-first-hour'
        )
        expect(docsPathForPathname('/groups')).toBe(
            '/docs/concepts/groups-and-settings'
        )
        expect(docsPathForPathname('/services/svc-1/settings')).toBe(
            '/docs/concepts/services-and-components'
        )
        expect(docsPathForPathname('/databases/db-1')).toBe(
            '/docs/operate/data-and-backups'
        )
    })

    it('prefers the longest matching prefix on segment boundaries', () => {
        expect(docsSurfaceForPathname('/releases/previews')).toBe('previews')
        expect(docsSurfaceForPathname('/releases/queue')).toBe('releaseQueue')
        expect(docsSurfaceForPathname('/releases/abc')).toBe('releases')
        expect(docsSurfaceForPathname('/network/certificates/abc')).toBe(
            'networkCertificates'
        )
        expect(docsSurfaceForPathname('/network')).toBe('network')
        expect(docsSurfaceForPathname('/settings/usage/billing/cost')).toBe(
            'settingsUsage'
        )
        expect(docsSurfaceForPathname('/settings/secrets/providers')).toBe(
            'settingsSecrets'
        )
    })

    it('normalises trailing slashes and ignores query/hash', () => {
        expect(docsSurfaceForPathname('/groups/team/shop/')).toBe('groups')
        expect(docsSurfaceForPathname('/metrics/traces?traceId=abc')).toBe(
            'metricsTraces'
        )
        expect(docsSurfaceForPathname('/metrics/traces/')).toBe('metricsTraces')
    })

    it('returns unmapped for routes without a truthful docs target', () => {
        expect(docsSurfaceForPathname('/assistant')).toBeNull()
        expect(docsPathForPathname('/assistant')).toBeNull()
        expect(docsSurfaceForPathname('/settings')).toBeNull()
        expect(docsSurfaceForPathname('/unknown/deep/path')).toBeNull()
    })

    it('keeps every surface on a valid portal path', () => {
        for (const [surface, path] of Object.entries(DOCS_BY_SURFACE)) {
            expect(normalizeDocsPath(path), surface).toBe(path)
            expect(path.endsWith('/'), surface).toBe(false)
        }
    })
})

describe('docs base URL normalisation', () => {
    it('accepts http and https URLs and trims trailing slashes', () => {
        expect(normalizeDocsBaseUrl('http://localhost:3020')).toBe(
            'http://localhost:3020'
        )
        expect(normalizeDocsBaseUrl(' https://docs.example.com/ ')).toBe(
            'https://docs.example.com'
        )
        expect(normalizeDocsBaseUrl('https://example.com/help///')).toBe(
            'https://example.com/help'
        )
    })

    it('refuses missing, malformed, non-web and credentialed URLs', () => {
        expect(normalizeDocsBaseUrl(undefined)).toBeNull()
        expect(normalizeDocsBaseUrl(null)).toBeNull()
        expect(normalizeDocsBaseUrl('')).toBeNull()
        expect(normalizeDocsBaseUrl('   ')).toBeNull()
        expect(normalizeDocsBaseUrl('not a url')).toBeNull()
        expect(normalizeDocsBaseUrl('ftp://docs.example.com')).toBeNull()
        expect(normalizeDocsBaseUrl('javascript:alert(1)')).toBeNull()
        expect(
            normalizeDocsBaseUrl('https://user:pass@docs.example.com')
        ).toBeNull()
    })
})

describe('docs URL resolution', () => {
    it('joins the portal path with the static-export trailing slash', () => {
        expect(
            resolveDocsHref(
                '/docs/operate/releases',
                'https://docs.example.com/'
            )
        ).toBe('https://docs.example.com/docs/operate/releases/')
        expect(
            resolveDocsHref(
                '/docs/operate/releases/',
                'https://docs.example.com'
            )
        ).toBe('https://docs.example.com/docs/operate/releases/')
        expect(resolveDocsHref('/docs', 'https://example.com/help')).toBe(
            'https://example.com/help/docs/'
        )
    })

    it('returns null when the base URL or path is invalid', () => {
        expect(resolveDocsHref('/docs/operate/releases', undefined)).toBeNull()
        expect(resolveDocsHref('/docs/operate/releases', '')).toBeNull()
        expect(resolveDocsHref('/other/page', BASE)).toBeNull()
        expect(resolveDocsHref('/docs/../secret', BASE)).toBeNull()
        expect(resolveDocsHref('https://evil.example/docs', BASE)).toBeNull()
        expect(resolveDocsHomeHref(undefined)).toBeNull()
    })

    it('resolves the docs portal home', () => {
        expect(resolveDocsHomeHref(BASE)).toBe('https://docs.example.com/docs/')
    })
})

describe('resolveContextualDocs', () => {
    it('returns a ready link for a mapped route and configured base', () => {
        expect(
            resolveContextualDocs(
                '/releases/previews/',
                'https://docs.example.com/'
            )
        ).toEqual({
            state: 'ready',
            surface: 'previews',
            path: '/docs/concepts/environments-and-previews',
            href: 'https://docs.example.com/docs/concepts/environments-and-previews/',
        })
    })

    it('reports unmapped without a fabricated link', () => {
        expect(resolveContextualDocs('/assistant', BASE)).toEqual({
            state: 'unmapped',
            pathname: '/assistant',
        })
    })

    it('reports unconfigured base as a refusal, not a dead link', () => {
        expect(resolveContextualDocs('/groups', undefined)).toEqual({
            state: 'unconfigured',
            surface: 'groups',
            path: '/docs/concepts/groups-and-settings',
            pathname: '/groups',
        })
        expect(resolveContextualDocs('/groups', 'ftp://bad')).toMatchObject({
            state: 'unconfigured',
            surface: 'groups',
        })
    })
})
