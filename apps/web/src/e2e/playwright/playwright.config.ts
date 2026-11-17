import { defineConfig } from '@playwright/test'

/**
 * Playwright harness for the product journeys (`JRN-001` … `JRN-008`).
 *
 *   E2E_BASE_URL=http://localhost:3000 E2E_API_URL=http://localhost:3005 \
 *   E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… \
 *   bunx playwright test -c apps/web/src/e2e/playwright/playwright.config.ts
 *
 * One project per journey; the spec titles carry the `@J<n>` tag. CI grouping
 * (`JRN-002`): `@pr` = j2,j3,j4,j6 (plus smoke/web); nightly = j1,j5.
 */

/* eslint-disable turbo/no-undeclared-env-vars -- harness inputs, not build-time task variables */
const { CI, E2E_BASE_URL } = process.env
/* eslint-enable turbo/no-undeclared-env-vars */

const baseURL = E2E_BASE_URL ?? 'http://localhost:3000'

/** One project per journey; the spec titles carry the `@J<n>` tag. */
const journey = (id: string) => ({
    name: id.toLowerCase(),
    grep: new RegExp(`@${id}\\b`),
})

export default defineConfig({
    testDir: '.',
    // Only `*.pw.ts` files: Vitest owns `*.spec.ts`, and its unit project would
    // otherwise collect these.
    testMatch: /.*\.pw\.ts$/,
    fullyParallel: false,
    // One stack, one browser: journeys mutate shared state.
    workers: 1,
    forbidOnly: Boolean(CI),
    retries: CI ? 1 : 0,
    timeout: 300_000,
    expect: { timeout: 15_000 },
    reporter: CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
    use: {
        baseURL,
        httpCredentials: undefined,
        // JRN-001 rules: trace on first retry, video only on failure. Pebble's
        // CA is not in the trust store, so certificate errors are expected in J3.
        ignoreHTTPSErrors: true,
        trace: 'on-first-retry',
        video: 'retain-on-failure',
        screenshot: 'only-on-failure',
        viewport: { width: 1280, height: 800 },
        launchOptions: {
            args: ['--host-resolver-rules=MAP *.e2e.test 127.0.0.1'],
        },
    },
    projects: [
        { name: 'smoke', grep: /@smoke\b/ },
        journey('J1'),
        journey('J2'),
        journey('J3'),
        journey('J4'),
        journey('J5'),
        journey('J6'),
        // Accessibility + 375 px responsiveness (WEB-124) is not a journey.
        { name: 'web', grep: /@web\b/ },
    ],
})
