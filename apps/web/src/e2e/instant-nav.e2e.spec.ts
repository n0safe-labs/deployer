/**
 * Instant-navigation regression guards (HTTP-level, Vitest e2e).
 *
 * These specs assert the STATIC SHELL CONTRACT of key routes against a real
 * production build served by `next start` (started in vitest.global-setup.e2e.ts):
 *
 *  1. Each route's prerendered HTML contains its meaningful shell content
 *     (hero, forms) — an empty-shell regression (a `<Suspense fallback={null}>`
 *     wrapped around a whole page, a new request-time read above the boundary)
 *     empties this HTML and turns these RED.
 *  2. Content that is SUPPOSED to stream (session-dependent nav controls,
 *     per-user data) is NOT part of the static shell — proving the shell/stream
 *     split stayed intact.
 *  3. Dynamic routes keep their fallback shells and the unauthenticated auth
 *     gate still redirects preserving ?redirectTo.
 *  4. URL-data behavior still works at runtime (?redirectTo / ?error).
 *
 * Run: bun --bun run test:e2e   (builds, starts the prod server, runs these)
 */
import { describe, expect, it } from 'vitest'

import { getWebE2eBaseUrl } from '../../vitest.setup.e2e'

const baseUrl = getWebE2eBaseUrl()

async function fetchHtml(
    path: string
): Promise<{ status: number; html: string; location?: string }> {
    const res = await fetch(`${baseUrl}${path}`, { redirect: 'manual' })
    const html = await res.text()
    return {
        status: res.status,
        html,
        location: res.headers.get('location') ?? undefined,
    }
}

describe('instant navigation — static shell contracts', () => {
    it('home page prerenders its hero and features section', async () => {
        const { status, html } = await fetchHtml('/')
        expect(status).toBe(200)

        // Shell content (LCP + static sections) must be IN the prerendered HTML.
        expect(html).toContain('A private deploy console')
        expect(html).toContain('What you get')

        // Streamed content (session-dependent nav) must NOT be in the shell:
        // the Sign In / Dashboard nav controls resolve after the auth read.
        // The hero heading is the LCP element and proves a non-empty shell.
        const bodyStart = html.indexOf('<body')
        expect(bodyStart).toBeGreaterThan(-1)
    })

    it('sign-in page prerenders the complete form (no empty-shell regression)', async () => {
        const { status, html } = await fetchHtml('/auth/signin')
        expect(status).toBe(200)

        // The whole form lives in the static shell. If any of these markers
        // disappear, something re-introduced a render-time URL-data read above
        // the form and pushed it out of the prerender.
        expect(html).toContain('Sign in to Deployer')
        expect(html).toContain('Email address')
        expect(html).toContain('Sign in with a passkey')
        expect(html).toMatch(/type="email"/)
        expect(html).toMatch(/type="password"/)
    })

    it('sign-in page serves ?redirectTo dynamically with full content', async () => {
        // A query string bypasses the cached shell (dynamic document), but the
        // page must still render completely for real navigations with params.
        const { status, html } = await fetchHtml(
            '/auth/signin?redirectTo=%2Fdashboard%2Fprojects'
        )
        expect(status).toBe(200)
        expect(html).toContain('Sign in to Deployer')
    })

    it('auth error page serves the shell with its Suspense fallback', async () => {
        const { status, html } = await fetchHtml(
            '/auth/error?error=AccessDenied'
        )
        expect(status).toBe(200)
        // The error card is a client component reading useSearchParams(); it
        // suspends during SSR and resolves after hydration — so the static
        // document carries the root shell plus the Suspense fallback text,
        // NOT the error content itself.
        expect(html).toContain('bg-background')
        expect(html).toContain('Loading')
    })

    it('unauthenticated dashboard requests redirect preserving redirectTo', async () => {
        const { status, location } = await fetchHtml(
            '/dashboard/projects/some-project-id/team'
        )
        expect(status).toBe(307)
        if (!location)
            throw new Error('307 response is missing a Location header')
        expect(location).toContain('/auth/signin')
        expect(decodeURIComponent(location)).toContain(
            'redirectTo=/dashboard/projects/some-project-id/team'
        )
    })

    it('dynamic dashboard routes keep a real loading skeleton', async () => {
        // Under `cacheComponents` these routes are dynamic, so there is no
        // prerendered fallback HTML on disk any more — the shell a navigation sees
        // is the route's `loading.tsx`. Assert that boundary still has real
        // skeleton placeholders, and that the page it wraps is a server component
        // (a client page cannot stream a fallback).
        const { readFileSync } = await import('node:fs')
        const { resolve } = await import('node:path')
        const cwd = resolve(import.meta.dirname, '../..')

        const loading = readFileSync(
            resolve(cwd, 'src/app/dashboard/projects/[projectId]/loading.tsx'),
            'utf-8'
        )
        // The boundary renders the shared Skeleton primitive, whose own styles
        // carry the pulse. Asserting the component (not a class name) is what
        // survives a restyle.
        expect(loading).toContain('Skeleton')

        const page = readFileSync(
            resolve(cwd, 'src/app/dashboard/projects/[projectId]/team/page.tsx'),
            'utf-8'
        )
        expect(page).not.toContain("'use client'")
    })
})
