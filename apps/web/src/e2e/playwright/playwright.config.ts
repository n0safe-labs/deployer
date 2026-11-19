import { createRequire } from 'node:module'

/**
 * Playwright harness for the product journeys (JRN-001).
 *
 * `@playwright/test` is NOT a declared dependency yet. Adding it means touching
 * `apps/web/package.json` and `bun.lock`, which this change set must not do.
 * The runner is therefore loaded lazily: when it is missing, this module still
 * type-checks and `import`-s, but the config is inert. Install it (see
 * `./README.md`) to run the specs.
 *
 * Run (once installed):
 *   bunx playwright test -c src/e2e/playwright/playwright.config.ts
 *   bunx playwright test -c src/e2e/playwright/playwright.config.ts --project j2
 *   E2E_BASE_URL=https://staging.example bunx playwright test -c ... --project smoke
 *
 * Journey projects mirror journeys.md: J1 and J5 are `@nightly` (VM or DinD),
 * J2/J3/J4/J6 are `@pr`. Tier grouping for CI (JRN-002):
 *   --project j2 --project j3 --project j4 --project j6   (pull request)
 *   --project j1 --project j5                             (nightly)
 */

type PlaywrightConfig = Record<string, unknown>
type DefineConfig = (config: PlaywrightConfig) => PlaywrightConfig

const require = createRequire(import.meta.url)

function loadDefineConfig(): DefineConfig {
    try {
        const mod = require('@playwright/test') as { defineConfig: DefineConfig }
        return mod.defineConfig
    } catch {
        // No runner installed: return the config unchanged so type-check and any
        // tooling that merely imports this file keep working.
        return (config) => config
    }
}

// eslint-disable-next-line turbo/no-undeclared-env-vars -- harness input, not a build-time task variable
const { CI, E2E_BASE_URL } = process.env
const baseURL = E2E_BASE_URL ?? 'http://localhost:3000'

/** One project per journey; the spec titles carry the `@J<n>` tag. */
const journey = (id: string): PlaywrightConfig => ({
    name: id.toLowerCase(),
    grep: new RegExp(`@${id}\\b`),
})

export default loadDefineConfig()({
    testDir: '.',
    // Only `*.pw.ts` files: Vitest owns `*.spec.ts`, and its unit project would
    // otherwise collect these.
    testMatch: /.*\.pw\.ts$/,
    fullyParallel: false,
    // One stack, one browser: journeys mutate shared state.
    workers: 1,
    forbidOnly: Boolean(CI),
    retries: CI ? 1 : 0,
    timeout: 120_000,
    expect: { timeout: 10_000 },
    reporter: CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
    use: {
        baseURL,
        // JRN-001 rules: trace on first retry, video only on failure.
        trace: 'on-first-retry',
        video: 'retain-on-failure',
        screenshot: 'only-on-failure',
        viewport: { width: 1280, height: 800 },
    },
    // Support containers (Gitea, Pebble + challenge server, authoritative DNS,
    // Mailpit, mock Cloudflare, webhook sink) are NOT in the repo yet. They are
    // documented in ./README.md and start in the stack fixture once they exist.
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
