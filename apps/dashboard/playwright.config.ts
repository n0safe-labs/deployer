/* eslint-disable turbo/no-undeclared-env-vars -- Playwright runs outside turbo; these are suite-local overrides, not build inputs. */
import path from 'node:path'

import { defineConfig, devices } from '@playwright/test'

/**
 * The dashboard's Playwright config.
 *
 * The specs and their BFF stub live in `packages/e2e-dashboard`; this file only owns the
 * process and browser setup, so a dashboard developer runs `bun --cwd
 * packages/e2e-dashboard run test` and the Next server starts here with the same config
 * the app uses in development.
 *
 * The suite is opt-in (see the `dashboard-e2e` CI job): it starts Next and a browser,
 * which is too slow for every pull request. `DASHBOARD_E2E_COMMAND` lets CI start a
 * production build (`bun run start`) after building once for the bundle budget; local
 * runs use `bun run dev` and reuse a server that is already up.
 */
const PORT = Number(process.env.DASHBOARD_E2E_PORT ?? 3100)
const BASE_URL = `http://127.0.0.1:${String(PORT)}`
const API_URL = process.env.DASHBOARD_E2E_API_URL ?? 'http://127.0.0.1:43107'

// The perf spec writes its artifact under `apps/dashboard/test-results`; tell it where
// the workspace root is without depending on Playwright's cwd.
process.env.DASHBOARD_E2E_ROOT = __dirname

export default defineConfig({
    testDir: path.resolve(__dirname, '../../packages/e2e-dashboard/src'),
    testMatch: '**/*.spec.ts',
    fullyParallel: false,
    workers: 1,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI === 'true' ? 1 : 0,
    timeout: 90_000,
    expect: { timeout: 10_000 },
    reporter: [
        ['list'],
        ['html', { open: 'never', outputFolder: 'test-results/html' }],
    ],
    outputDir: 'test-results/artifacts',
    use: {
        baseURL: BASE_URL,
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
        video: 'off',
        viewport: { width: 1280, height: 900 },
    },
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
        },
    ],
    webServer: {
        command: process.env.DASHBOARD_E2E_COMMAND ?? 'bun run dev',
        cwd: __dirname,
        url: `${BASE_URL}/signin`,
        timeout: 180_000,
        reuseExistingServer: process.env.CI !== 'true',
        env: {
            API_URL,
            NEXT_PUBLIC_API_URL: API_URL,
            DASHBOARD_PORT: String(PORT),
            NEXT_TELEMETRY_DISABLED: '1',
        },
    },
})
