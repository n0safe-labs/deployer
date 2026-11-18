/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- @playwright/test is an optional dependency; its types are absent until the harness is installed (see README.md) */
/**
 * Accessibility and 375 px responsiveness (WEB-124, wave-3/09 §5).
 *
 * - axe gates the six core surfaces at `serious`+, one run per surface plus one
 *   run with `data-contrast="more"`; axe runs only when `@axe-core/playwright`
 *   is installed, so the test reports "skipped" rather than failing.
 * - The focus-ring test needs no extra dependency: it tabs once and reads the
 *   computed outline of the focused element.
 * - The responsive check asserts the document does not overflow 375 px and
 *   attaches a full-page screenshot.
 *
 * Tags: @web @pr. Skipped when no stack is configured.
 */
import { expect, test } from '@playwright/test'

import type { Page, TestInfo } from '@playwright/test'

import { isStackConfigured } from '../fixtures/stack'

/**
 * The six core surfaces (37 §6, 09 §5 step 8): the command center, the
 * operations inbox, the three inventories an operator lives in, and account
 * settings — which is also where the contrast preference lives.
 */
const CORE_SURFACES = [
    '/dashboard',
    '/dashboard/operations',
    '/dashboard/nodes',
    '/dashboard/projects',
    '/dashboard/deployments',
    '/dashboard/settings/account',
] as const
const MOBILE_VIEWPORT = { width: 375, height: 812 } as const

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

    for (const route of CORE_SURFACES) {
        test(`${route} has no serious or critical axe violations`, async ({
            page,
        }: {
            page: Page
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

    test('high contrast adds no violation on the command center', async ({
        page,
    }: {
        page: Page
    }) => {
        const AxeBuilderCtor = await loadAxeBuilder()
        if (AxeBuilderCtor === null) {
            test.skip(true, 'axe not installed (see README.md)')
            return
        }

        await page.goto('/dashboard')
        // The preference is an attribute on <html>; set it the way the toggle
        // does, then re-run the same gate against the high-contrast tokens.
        await page.evaluate(() => {
            document.documentElement.dataset.contrast = 'more'
        })
        const results = await new AxeBuilderCtor({ page })
            .withTags(['wcag2a', 'wcag2aa'])
            .analyze()
        const serious = results.violations.filter(
            (v) => v.impact === 'serious' || v.impact === 'critical'
        )
        expect(serious, serious.map((v) => `${v.id}: ${v.help}`).join('\n')).toEqual(
            []
        )
    })

    /**
     * One cursor (37 D9): the first tab stop paints an opaque ring of at least
     * 2 px. This asserts the CSS contract, not a class name, so a call site
     * that deletes its ring is still covered by the token layer.
     */
    test('the first tab stop paints a 2 px opaque focus ring', async ({
        page,
    }: {
        page: Page
    }) => {
        await page.goto('/dashboard')
        await page.keyboard.press('Tab')
        const ring = await page.evaluate(() => {
            const el = document.activeElement
            if (!(el instanceof HTMLElement)) return null
            const style = getComputedStyle(el)
            return {
                width: Number.parseFloat(style.outlineWidth),
                style: style.outlineStyle,
                colour: style.outlineColor,
            }
        })
        expect(ring?.style).not.toBe('none')
        expect(ring?.width ?? 0).toBeGreaterThanOrEqual(2)
        // Opaque: an alpha-composited ring is the defect this replaces.
        expect(ring?.colour ?? '').not.toMatch(/rgba\([^)]*,\s*0?\.\d+\)/)
    })
})

test.describe('responsive @web @pr', () => {
    test.skip(
        !isStackConfigured(),
        'No stack: set E2E_BASE_URL (see src/e2e/playwright/README.md)'
    )

    for (const route of CORE_SURFACES) {
        test(`${route} does not overflow 375 px`, async (
            { page }: { page: Page },
            testInfo: TestInfo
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
