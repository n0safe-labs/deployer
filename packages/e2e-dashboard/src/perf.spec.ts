/* eslint-disable turbo/no-undeclared-env-vars -- Playwright is not a turbo task; these select the perf mode and the workspace root. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import {
    checkVitalBudgets,
    summarizeVitals,
    type WebVitalBudgets,
    type WebVitalSample,
} from '../../../apps/dashboard/perf/web-vitals'

import { expect, test } from './fixtures/test'

/**
 * The performance budget half of the dashboard e2e suite.
 *
 * `instrumentation-client.ts` exposes the latest sample of each metric on
 * `window.__DEPLOYER_WEB_VITALS__`; this spec visits the main routes, collects the worst
 * sample, writes the artifact `perf/check-web-vitals.ts` reads, and fails when a route is
 * over `perf/budgets.json`.
 *
 * Off by default because a cold `next dev` compiles while it measures. CI runs it against
 * a production build with `DASHBOARD_E2E_PERF=1`.
 */
const ROOT = process.env.DASHBOARD_E2E_ROOT ?? process.cwd()
const ROUTES = ['/', '/services', '/releases', '/signin'] as const

test.describe.configure({ mode: 'serial' })
test.skip(
    process.env.DASHBOARD_E2E_PERF !== '1',
    'set DASHBOARD_E2E_PERF=1 and run against a production build'
)

declare global {
    interface Window {
        __DEPLOYER_WEB_VITALS__?: Partial<Record<string, WebVitalSample>>
    }
}

test('main routes stay inside the web-vitals budget', async ({
    page,
    dashboardApi,
}) => {
    dashboardApi.authenticate()
    const samples: WebVitalSample[] = []

    for (const route of ROUTES) {
        await page.goto(route)
        await page.waitForLoadState('networkidle')
        await page.waitForFunction(
            () => window.__DEPLOYER_WEB_VITALS__?.TTFB !== undefined,
            undefined,
            { timeout: 10_000 }
        )
        // LCP can settle one frame after the first paint; the instrumentation updates the
        // same object in place, so a short read is enough.
        await page.waitForTimeout(800)
        const collected = (await page.evaluate(() =>
            Object.values(window.__DEPLOYER_WEB_VITALS__ ?? {})
        )) as WebVitalSample[]
        expect(collected.length).toBeGreaterThan(0)
        for (const sample of collected) {
            samples.push({ ...sample, path: route })
        }
    }

    const budgets = JSON.parse(
        readFileSync(join(ROOT, 'perf/budgets.json'), 'utf8')
    ) as { vitals: WebVitalBudgets }
    const violations = checkVitalBudgets(samples, budgets.vitals)

    const output = join(ROOT, 'test-results/web-vitals.json')
    mkdirSync(dirname(output), { recursive: true })
    writeFileSync(
        output,
        `${JSON.stringify({ samples, summary: summarizeVitals(samples) }, null, 2)}\n`
    )

    expect(violations, JSON.stringify(violations, null, 2)).toEqual([])
})
