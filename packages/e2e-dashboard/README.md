# Dashboard end-to-end suite

The dashboard's browser suite: one real Next process, one headless Chromium, and a
stubbed BFF at the network boundary. It proves the parts a jsdom component test cannot:
the App Router shell, URL state, the auth gate, focus behaviour and the web-vitals
instrumentation.

## Why the BFF is stubbed

The dashboard is a client of `@deployer/bff-contracts`; every read goes through
`/api/*`, which Next rewrites to the BFF. Booting the BFF, its services, Postgres and
an identity provider would make this suite slow and flaky for a UI change. Instead
`src/fixtures/api.ts` registers a Playwright route for `**/api/**` before navigation and
answers the handful of procedures these screens read with contract-shaped seed data.
The session cookie is not real: `/api/api/auth/get-session` is part of the same stub.

This is deliberately **not** a replacement for BFF contract tests. It tests the console:
selectors, navigation, focus, and the shape it consumes.

## Layout

- `../../apps/dashboard/playwright.config.ts` — starts the dashboard (`bun run dev` by
  default, `bun run start` in CI after a build), points Playwright at this folder.
- `src/fixtures/api.ts` — the API stub and seed data.
- `src/fixtures/test.ts` — the `test` export with the auto `dashboardApi` fixture.
- `src/dashboard.spec.ts` — sign-in → services → releases, plus the phone drawer.
- `src/perf.spec.ts` — collects `window.__DEPLOYER_WEB_VITALS__` on the main routes and
  checks it against `apps/dashboard/perf/budgets.json`. Skipped unless
  `DASHBOARD_E2E_PERF=1` (run it against a production build, not a cold dev server).

## Run

```sh
# one terminal: the dashboard is started by Playwright
cd packages/e2e-dashboard && bun run test:e2e

# production numbers
cd apps/dashboard && bun run build
cd ../.. && DASHBOARD_E2E_PERF=1 bun --cwd packages/e2e-dashboard run test:perf
```

The suite is opt-in in CI (`dashboard-e2e` job, workflow dispatch with
`DEPLOYER_E2E_DASHBOARD=true`): it builds the dashboard and drives a browser, which is
too slow for every pull request.
