/**
 * Route and response-header contract (Vitest e2e tier).
 *
 * The existing specs cover static-shell content (`instant-nav`) and accessible
 * markup (`a11y`). This one pins the HTTP contract that neither owns:
 *
 *  1. the baseline security headers from `next.config.ts` reach every route
 *     (they regress silently — nothing else asserts them);
 *  2. unknown paths answer 404 instead of a 200 soft-404;
 *  3. `robots.txt` / `sitemap.xml` / the web manifest are served, and robots
 *     keeps the authenticated areas out of the index;
 *  4. the email-verification page renders its shell without a token.
 *
 * Runs in the existing `e2e` project against `next start`; no new dependency.
 * This is the HTTP-level part of the journey smoke (`JRN-001`); browser-only
 * journeys still wait for `@playwright/test` (see `playwright/README.md`).
 */
import { describe, expect, it } from 'vitest'

import { getWebE2eBaseUrl } from '../../vitest.setup.e2e'

const baseUrl = getWebE2eBaseUrl()

const BASELINE_HEADERS = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'x-frame-options': 'DENY',
    'cross-origin-opener-policy': 'same-origin',
} as const

describe('response contract — headers, 404 and discovery files @web', () => {
    for (const path of ['/', '/auth/signin']) {
        it(`${path} carries the baseline security headers`, async () => {
            const res = await fetch(`${baseUrl}${path}`)
            expect(res.status).toBe(200)
            for (const [name, value] of Object.entries(BASELINE_HEADERS)) {
                expect(res.headers.get(name), `${name} on ${path}`).toBe(value)
            }
            expect(res.headers.get('permissions-policy')).toContain(
                'camera=()'
            )
        })
    }

    it('an unknown path answers 404', async () => {
        const res = await fetch(`${baseUrl}/definitely-not-a-route`, {
            redirect: 'manual',
        })
        expect(res.status).toBe(404)
    })

    it('robots.txt is served and excludes authenticated areas', async () => {
        const res = await fetch(`${baseUrl}/robots.txt`)
        expect(res.status).toBe(200)
        const body = await res.text()
        for (const path of ['/dashboard', '/manage', '/auth', '/setup']) {
            expect(body, `robots.txt should disallow ${path}`).toContain(
                `Disallow: ${path}`
            )
        }
    })

    it('sitemap.xml is served as XML', async () => {
        const res = await fetch(`${baseUrl}/sitemap.xml`)
        expect(res.status).toBe(200)
        // next-sitemap emits an index at /sitemap.xml and the URLs in sitemap-0.xml.
        expect(await res.text()).toMatch(/<sitemapindex|<urlset/)
    })

    it('the web manifest is served as JSON', async () => {
        const res = await fetch(`${baseUrl}/site.webmanifest`)
        expect(res.status).toBe(200)
        const manifest = (await res.json()) as { name?: string }
        expect(manifest.name?.trim()).toBeTruthy()
    })

    it('the verification page renders without a token', async () => {
        const res = await fetch(`${baseUrl}/auth/verify`)
        expect(res.status).toBe(200)
        const html = await res.text()
        expect(html).toContain('no token')
        expect(html).toMatch(/<title>/)
    })
})
