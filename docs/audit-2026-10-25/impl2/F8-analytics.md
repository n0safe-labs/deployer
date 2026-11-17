# F8 — Analytics: URL range, compare, run markers, breakdown contract

Scope: `apps/web/src/app/dashboard/analytics/**`, `apps/web/src/domains/analytics/**`,
`packages/contracts/identity/modules/analytics/**`. No API implementation file was in
scope (`tier/runtime` has no analytics module; the service lives in `tier/identity`), so
this wave does the contract + UI half of 43 features 1, 2, 3, 5.

## Changed

- **Range + compare in the URL** (`analytics-view-client.tsx`): `?range=` and
  `?compare=none|previous` are read/written through `next/navigation`, so a view is
  shareable and survives back/forward. Default range is now `7d` (target design).
- **Bucket derived, not selected** (`_utils/range.ts`): the granularity `Select` is gone;
  `finestGranularity(range)` (was `coerceGranularity`'s `allowed[length-1]`, 09-14) is
  used and printed in words ("per one hour").
- **`1y` deleted** from `timeRangeSchema`, `TimeRange` and the label/window maps: 365
  day-buckets against the API's 200 cap (09-14, acceptance 2).
- **Compare-to-previous**: `compare` input, optional `previous` output totals; the card
  says "no prior data to compare with" for a zero baseline and "comparison not available
  yet" when the payload omits the field — never −100% (`_utils/compare.ts`, tested).
- **Run markers**: the newest 100 `deploymentEndpoints.list` rows are placed by
  `createdAt` under the axis (`_utils/markers.ts`, tested) and listed with links to
  `?deploymentId=` in a keyboard-reachable data table; the page cap is stated.
- **Breakdown contract**: `groupBy: 'service' | 'project'` and optional `breakdown[]` on
  `getDeploymentMetricsInputSchema`/output. No UI control until the producer fills it.
- **One chart vocabulary**: `--status-live`/`--status-danger` instead of two neighbouring
  `--chart-*` purples, rollback bars also differ by dash (1.4.1), legend states the unit,
  and the `sr-only` table became a `<details>` that replaces the chart below `md`.
- Tests: `_utils/range.test.ts` updated; `_utils/compare.test.ts` and
  `_utils/markers.test.ts` added.

## Could not do / coordinator

- **Identity must honour the new fields**: `readMetricsQuery`
  (`tier/identity/.../analytics.controller.ts:715`) drops `groupBy`/`compare`, and
  `deploymentMetricsImpl` has no previous-window read (its `period` argument already
  supports an absolute window — reuse it). Until then both are accepted and ignored.
- **Rollback markers** need a per-run rollback flag or a range-filterable rollback list;
  neither exists, so markers cover deployments only and the card says so.
- `analytics/route.info.ts` declares no search params and `dr:build` was not run, so
  `range`/`compare` are not in the typed route; add them at the cut if typed links matter.
- `reports-panel.tsx` still has **zero importers** (pre-existing); deleting it also strands
  the report hooks/fixtures, so it is left for the generate/download-vs-delete decision.
- `rangeFor()` in `tier/identity` still returns `'1y'` for report periods over 90 days,
  which is no longer a declared range; clamp it to `'90d'`.
- Rule 5 respected: no build/test/`dr:build`. Suggested gate:
  `bun x turbo run lint type-check test --filter=@deployer/identity-contracts --filter=@deployer/web`.
