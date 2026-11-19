/**
 * Smoke spec: the harness is wired, the web app answers, and its two public
 * entry points render. This is the spec that must be green before the journey
 * specs (JRN-001 "Done when").
 *
 * Tags: @smoke @pr. Skipped when no stack is configured.
 */
import { expect, test } from '@playwright/test'

import { isStackConfigured } from '../fixtures/stack'

test.describe('smoke @smoke @pr', () => {
    test.skip(
        !isStackConfigured(),
        'No stack: set E2E_BASE_URL (see src/e2e/playwright/README.md)'
    )

    test('home page renders its hero within the page-load budget', async ({
        page,
    }) => {
        const started = Date.now()
        const response = await page.goto('/')
        expect(response?.status()).toBe(200)
        await expect(
            page.getByRole('heading', { name: 'A private deploy console' })
        ).toBeVisible()
        // Smoke budget only; the real J1 budget (<= 5 min install to deploy)
        // is asserted in first-run.pw.ts when that journey is unblocked.
        expect(Date.now() - started).toBeLessThan(30_000)
    })

    test('sign-in form is reachable by label', async ({ page }) => {
        await page.goto('/auth/signin')
        await expect(page.getByLabel('Email address')).toBeVisible()
        await expect(page.getByLabel('Password')).toBeVisible()
    })
})
