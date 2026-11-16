/**
 * Accessibility scaffolding (WEB-124), Vitest tier.
 *
 * Runs against the production build served by the existing e2e global setup and
 * checks the rules that are observable in the served HTML. Browser-only checks
 * (axe, 375 px layout) live in `playwright/journeys/a11y-responsive.pw.ts` and
 * are skipped until `@playwright/test` is a dependency.
 *
 * `it.fails(...)` records a KNOWN current violation: it passes while the page
 * still violates the rule and fails once the page is fixed, which is the signal
 * to promote it to a normal `it(...)`.
 */
import { describe, expect, it } from 'vitest'

import { getWebE2eBaseUrl } from '../../vitest.setup.e2e'

const baseUrl = getWebE2eBaseUrl()
const PUBLIC_ROUTES = ['/', '/auth/signin'] as const

async function fetchHtml(path: string): Promise<string> {
    const res = await fetch(`${baseUrl}${path}`)
    expect(res.status, `${path} should return 200`).toBe(200)
    return res.text()
}

function attr(tag: string, name: string): string | undefined {
    return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]
}

describe('accessibility — served markup @web', () => {
    for (const route of PUBLIC_ROUTES) {
        it(`${route} declares lang, title, viewport and description`, async () => {
            const html = await fetchHtml(route)

            expect(html).toMatch(/<html[^>]*\slang="[a-z]{2,}"/i)
            expect(/<title>([^<]+)<\/title>/.exec(html)?.[1]?.trim()).toBeTruthy()
            expect(html).toContain('name="viewport"')
            expect(html).toContain('name="description"')
        })

        it(`${route} has no unlabelled images or positive tabindex`, async () => {
            const html = await fetchHtml(route)

            for (const image of html.match(/<img\b[^>]*>/g) ?? []) {
                const alt = attr(image, 'alt')
                expect(alt, `image without alt: ${image.slice(0, 120)}`).toBeDefined()
            }
            for (const tabindex of html.matchAll(/\stabindex="(\d+)"/g)) {
                expect(Number(tabindex[1])).toBeLessThanOrEqual(0)
            }
        })
    }

    it('home page has exactly one h1', async () => {
        const html = await fetchHtml('/')
        expect(html.match(/<h1\b/g)?.length ?? 0).toBe(1)
    })

    it('sign-in form controls are associated with a label', async () => {
        const html = await fetchHtml('/auth/signin')
        const inputs = html.match(/<input\b[^>]*>/g) ?? []
        expect(inputs.length).toBeGreaterThan(0)

        for (const input of inputs) {
            const id = attr(input, 'id')
            const labelled =
                attr(input, 'aria-label') !== undefined ||
                attr(input, 'aria-labelledby') !== undefined ||
                (id !== undefined && html.includes(`for="${id}"`))
            expect(labelled, `unlabelled input: ${input.slice(0, 120)}`).toBe(
                true
            )
        }
    })

    // Known gaps: recorded so they cannot silently disappear, and so fixing one
    // makes a test fail until the marker is replaced by a real assertion.
    it.fails('sign-in page has an h1 (known gap: CardTitle renders a div)', async () => {
        const html = await fetchHtml('/auth/signin')
        expect(html.match(/<h1\b/g)?.length ?? 0).toBeGreaterThanOrEqual(1)
    })

    it('home page exposes a main landmark', async () => {
        const html = await fetchHtml('/')
        expect(html).toMatch(/<main\b|role="main"/)
    })

    it.fails('/auth/signin exposes a main landmark (known gap)', async () => {
        const html = await fetchHtml('/auth/signin')
        expect(html).toMatch(/<main\b|role="main"/)
    })
})
