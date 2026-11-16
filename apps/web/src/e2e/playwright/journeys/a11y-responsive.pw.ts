/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- @playwright/test is an optional dependency; its types are absent until the harness is installed (see README.md) */
/**
 * Accessibility and 375 px responsiveness scaffolding (WEB-124).
 *
 * - axe runs only when `@axe-core/playwright` is installed; it is not a
 *   dependency yet, so the test reports "skipped" rather than failing.
 * - The responsive check needs no extra dependency: it asserts the document
 *   does not overflow a 375 px viewport and attaches a full-page screenshot.
 *
 * Tags: @web @pr. Skipped when no stack is configured.
 */
// @ts-expect-error optional dependency — install @playwright/test with the harness (see README.md)
import { expect, test } from '@playwright/test'

import { isStackConfigured } from '../fixtures/stack'

/** Routes the audit covers; extend as screens stabilize. */
const AUDITED_ROUTES = ['/', '/auth/signin'] as const
const MOBILE_VIEWPORT = { width: 375, height: 812 } as const

interface E2ePage {
    goto(url: string): Promise<unknown>
    setViewportSize(size: { width: number; height: number }): Promise<void>
    evaluate<T>(callback: () => T): Promise<T>
    screenshot(options?: { fullPage?: boolean }): Promise<unknown>
}

interface E2eTestInfo {
    attach(
        name: string,
        body: { body: unknown; contentType: string }
    ): Promise<void>
}

interface AxeViolation {
    id: string
    impact?: string | null
    help: string
    nodes: unknown[]
}

interface AxeResults {
    violations: AxeViolation[]
}

interface AxeBuilder {
    withTags(tags: string[]): AxeBuilder
    analyze(): Promise<AxeResults>
}

type AxeBuilderCtor = new (options: { page: unknown }) => AxeBuilder

async function loadAxeBuilder(): Promise<AxeBuilderCtor | null> {
    try {
        // @ts-expect-error optional dependency — install @axe-core/playwright to run axe
        const mod = (await import('@axe-core/playwright')) as {
            default: AxeBuilderCtor
        }
        return mod.default
    } catch {
        return null
    }
}

test.describe('accessibility @web @pr', () => {
    test.skip(
        !isStackConfigured(),
        'No stack: set E2E_BASE_URL (see src/e2e/playwright/README.md)'
    )

    for (const route of AUDITED_ROUTES) {
        test(`${route} has no serious or critical axe violations`, async ({
            page,
        }: {
            page: E2ePage
        }) => {
            const AxeBuilderCtor = await loadAxeBuilder()
            if (AxeBuilderCtor === null) {
                test.skip(
                    true,
                    'axe not installed: add @axe-core/playwright (see README.md)'
                )
                return
            }

            await page.goto(route)
            const results = await new AxeBuilderCtor({
                page,
            })
                .withTags(['wcag2a', 'wcag2aa'])
                .analyze()

            const serious = results.violations.filter(
                (violation) =>
                    violation.impact === 'serious' ||
                    violation.impact === 'critical'
            )
            expect(
                serious,
                serious
                    .map((v) => `${v.id} (${v.impact ?? 'unknown'}): ${v.help}`)
                    .join('\n')
            ).toEqual([])
        })
    }
})

test.describe('responsive @web @pr', () => {
    test.skip(
        !isStackConfigured(),
        'No stack: set E2E_BASE_URL (see src/e2e/playwright/README.md)'
    )

    for (const route of AUDITED_ROUTES) {
        test(`${route} does not overflow 375 px`, async (
            { page }: { page: E2ePage },
            testInfo: E2eTestInfo
        ) => {
            await page.setViewportSize(MOBILE_VIEWPORT)
            await page.goto(route)

            const overflow = await page.evaluate(
                () =>
                    document.documentElement.scrollWidth -
                    document.documentElement.clientWidth
            )
            // 1 px absorbs sub-pixel rounding.
            expect(overflow).toBeLessThanOrEqual(1)

            await testInfo.attach(`${route.replaceAll('/', '_')}-375.png`, {
                body: await page.screenshot({ fullPage: true }),
                contentType: 'image/png',
            })
        })
    }
})
