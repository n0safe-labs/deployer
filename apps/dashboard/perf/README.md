# Dashboard performance budgets

Two gates live here, both opt-in in CI (`dashboard-e2e` job):

1. **Client bundle** — `check-bundle-budget.ts` measures the gzipped JS chunks of each
   budgeted route from a production build and compares them with `budgets.json`.
2. **Web vitals** — `instrumentation-client.ts` observes LCP, CLS, INP, FCP and TTFB and
   exposes the latest sample on `window.__DEPLOYER_WEB_VITALS__` (plus a
   `deployer:web-vital` event and an optional beacon). The Playwright perf spec visits the
   main routes and writes `test-results/web-vitals.json`; `check-web-vitals.ts` checks the
   worst sample per route against the same `budgets.json`.

## Bundle measurement

Next 16's `build-manifest.json` only lists shared boot chunks for the App Router. The
complete client graph per route is in
`.next/server/app/<segment>/page_client-reference-manifest.js`: its `entryJSFiles` map
names every chunk a module entry needs. The checker unions those sets per route, gzips
each unique chunk once (level 9), and sums the bytes. It is stable enough to ratchet
against and does not claim to be a byte-exact transfer size.

```sh
bun --cwd apps/dashboard run build
bun apps/dashboard/perf/check-bundle-budget.ts
```

## Web vitals

```sh
bun --cwd apps/dashboard run build
DASHBOARD_E2E_PERF=1 DASHBOARD_E2E_COMMAND='bun run start' \
  bun --cwd packages/e2e-dashboard run test:perf
bun apps/dashboard/perf/check-web-vitals.ts
```

The perf spec is skipped without `DASHBOARD_E2E_PERF=1`: a cold `next dev` compiles while
it measures. The instrumentation itself always runs, so a deployment can beacon samples
to `NEXT_PUBLIC_WEB_VITALS_ENDPOINT` (nothing is sent when it is unset).

## Changing a budget

Move a number only with the measured value in the same change, and say which route and
which metric moved. Budgets are KiB of gzipped JS and milliseconds (CLS is unitless).

- `routes` keys are route URLs from `app-path-routes-manifest.json`; a dynamic route uses
  its pattern (`/status/[slug]`).
- `vitals` uses the Core Web Vitals "good" ceilings. The e2e spec fails on any route whose
  worst sample is over the number.
